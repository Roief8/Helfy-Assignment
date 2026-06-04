import type OpenAI from 'openai';
import { config } from './config.js';
import { loadCatalog, loadGuidelines } from './catalog.js';
import { queryInstant, queryRange, type PromData } from './prometheus.js';
import {
  searchLogs,
  aggregateLogs,
  type LogSearchFilters,
} from './elasticsearch.js';

// Tool definitions exposed to the model, plus the dispatcher that executes a
// requested tool against the real backends. Every handler is wrapped so a
// failure becomes a ToolResult.error (returned to the model) rather than
// crashing the loop — this is what lets the model self-correct a bad query.

type ChatTool = OpenAI.Chat.Completions.ChatCompletionTool;

export interface ToolResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

export const toolSchemas: ChatTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_metric_catalog',
      description:
        'Return the metric catalog: every metric and log field, what normal looks like, and what a change implies. Call this first when you are unsure what a metric means or what is normal.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_guidelines',
      description:
        'Return the observability guidelines: conventions, procedures, PromQL patterns, dashboard rules, and the investigation loop.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_prometheus',
      description:
        'Run an instant PromQL query against Prometheus and get the current value(s). Use for "what is X right now" questions, e.g. a p95 via histogram_quantile.',
      parameters: {
        type: 'object',
        properties: {
          promql: { type: 'string', description: 'A valid PromQL expression.' },
        },
        required: ['promql'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_prometheus_range',
      description:
        'Run a PromQL query over a time window and get a downsampled series plus first/last/min/max/avg per series. Use to see whether a signal is rising, spiking, or flat over time.',
      parameters: {
        type: 'object',
        properties: {
          promql: { type: 'string', description: 'A valid PromQL expression.' },
          window: {
            type: 'string',
            description: 'Relative window like "15m", "1h", "30s". Defaults to "15m".',
          },
        },
        required: ['promql'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_logs',
      description:
        'Search structured backend logs (newest first). Filters are ANDed. Use route for normalized route labels, path for concrete request paths, and error_code for stable failure grouping.',
      parameters: {
        type: 'object',
        properties: {
          event: { type: 'string', description: 'http_request | http_error | slow_query' },
          error_code: { type: 'string', description: 'e.g. payment_declined, insufficient_stock' },
          route: { type: 'string', description: 'Normalized route label, e.g. "/api/payment".' },
          path: { type: 'string', description: 'Raw request path, e.g. "/api/payment".' },
          request_id: { type: 'string', description: 'Trace one request across log lines.' },
          level: { type: 'string', description: 'info | warn | error' },
          status_code: { type: 'integer', description: 'HTTP status code.' },
          query: { type: 'string', description: 'Logical DB query name, e.g. "product_related".' },
          message: { type: 'string', description: 'Free-text match against error_message.' },
          since: { type: 'string', description: 'Relative window like "15m". Defaults to none (all time).' },
          size: { type: 'integer', description: 'Max documents (1-100, default 20).' },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'aggregate_logs',
      description:
        'Count logs grouped by a keyword field (terms aggregation). Use to get a breakdown, e.g. error counts by error_code, or request counts by route, without pulling raw documents.',
      parameters: {
        type: 'object',
        properties: {
          field: { type: 'string', description: 'Keyword field to group by, e.g. error_code, route, status_code.' },
          event: { type: 'string', description: 'Optional event filter.' },
          route: { type: 'string', description: 'Optional route filter.' },
          error_code: { type: 'string', description: 'Optional error_code filter.' },
          since: { type: 'string', description: 'Relative window like "15m".' },
          size: { type: 'integer', description: 'Number of buckets (1-50, default 10).' },
        },
        required: ['field'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_backend_health',
      description: 'Check whether the backend service is reachable (GET /healthz). Use to rule out a hard outage.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
];

// ---- result shaping -------------------------------------------------------

function round(n: number | null): number | null {
  return n === null ? null : Math.round(n * 1e4) / 1e4;
}

function num(v?: string): number | null {
  if (v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function downsample<T>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr;
  const stepSize = (arr.length - 1) / (max - 1);
  const out: T[] = [];
  for (let i = 0; i < max; i += 1) {
    out.push(arr[Math.round(i * stepSize)]!);
  }
  return out;
}

function shapeInstant(data: PromData): unknown {
  return {
    resultType: data.resultType,
    series: data.result.map((s) => ({ metric: s.metric, value: round(num(s.value?.[1])) })),
  };
}

function shapeRange(data: PromData): unknown {
  return {
    resultType: data.resultType,
    series: data.result.map((s) => {
      const values = (s.values ?? []).map(([t, v]) => [t, round(num(v))] as [number, number | null]);
      const nums = values.map((p) => p[1]).filter((x): x is number => x !== null);
      const summary = nums.length
        ? {
            first: nums[0]!,
            last: nums[nums.length - 1]!,
            min: round(Math.min(...nums)),
            max: round(Math.max(...nums)),
            avg: round(nums.reduce((a, b) => a + b, 0) / nums.length),
          }
        : null;
      return { metric: s.metric, summary, points: downsample(values, 15) };
    }),
  };
}

// ---- handlers -------------------------------------------------------------

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function int(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

async function getBackendHealth(): Promise<unknown> {
  const url = `${config.backendUrl.replace(/\/+$/, '')}/healthz`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const body = await res.json().catch(() => ({}));
    return { reachable: res.ok, status_code: res.status, body };
  } catch (err) {
    return { reachable: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function executeTool(
  name: string,
  args: Record<string, unknown>
): Promise<ToolResult> {
  try {
    switch (name) {
      case 'get_metric_catalog':
        return { ok: true, data: { catalog: await loadCatalog() } };

      case 'get_guidelines':
        return { ok: true, data: { guidelines: await loadGuidelines() } };

      case 'query_prometheus': {
        const promql = str(args['promql']);
        if (!promql) return { ok: false, error: 'query_prometheus requires "promql"' };
        return { ok: true, data: shapeInstant(await queryInstant(promql)) };
      }

      case 'query_prometheus_range': {
        const promql = str(args['promql']);
        if (!promql) return { ok: false, error: 'query_prometheus_range requires "promql"' };
        const window = str(args['window']) ?? '15m';
        return { ok: true, data: shapeRange(await queryRange(promql, window)) };
      }

      case 'search_logs': {
        const filters: LogSearchFilters = {
          event: str(args['event']),
          error_code: str(args['error_code']),
          route: str(args['route']),
          path: str(args['path']),
          request_id: str(args['request_id']),
          level: str(args['level']),
          status_code: int(args['status_code']),
          query: str(args['query']),
          message: str(args['message']),
          since: str(args['since']),
          size: int(args['size']),
        };
        return { ok: true, data: await searchLogs(filters) };
      }

      case 'aggregate_logs': {
        const field = str(args['field']);
        if (!field) return { ok: false, error: 'aggregate_logs requires "field"' };
        return {
          ok: true,
          data: await aggregateLogs({
            field,
            event: str(args['event']),
            route: str(args['route']),
            error_code: str(args['error_code']),
            since: str(args['since']),
            size: int(args['size']),
          }),
        };
      }

      case 'get_backend_health':
        return { ok: true, data: await getBackendHealth() };

      default:
        return { ok: false, error: `unknown_tool: ${name}` };
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
