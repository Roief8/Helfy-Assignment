import { config } from './config.js';

// Thin Elasticsearch HTTP client for the structured shop logs.
// `searchLogs` returns matching documents (newest first); `aggregateLogs`
// returns terms-bucket counts for a keyword field. Both throw a descriptive
// Error on failure so the tools layer can return it to the model.

const TIMEOUT_MS = 8000;
const DURATION_RE = /^\d+[smhd]$/;

export interface LogSearchFilters {
  event?: string;
  error_code?: string;
  route?: string;
  path?: string; // raw request path (reliable locator on error events)
  request_id?: string;
  level?: string;
  status_code?: number;
  query?: string; // logical DB query name (keyword field "query")
  message?: string; // free-text match against error_message
  since?: string; // relative window, e.g. "15m" -> @timestamp >= now-15m
  size?: number;
}

export interface LogSearchResult {
  total: number;
  hits: Array<Record<string, unknown>>;
}

export interface LogAggSpec {
  field: string; // keyword field to group by, e.g. "error_code"
  event?: string;
  route?: string;
  error_code?: string;
  since?: string;
  size?: number; // number of buckets
}

export interface LogAggResult {
  total: number;
  buckets: Array<{ key: unknown; doc_count: number }>;
}

interface EsResponse {
  hits?: { total?: { value?: number }; hits?: Array<{ _source?: Record<string, unknown> }> };
  aggregations?: { group?: { buckets?: Array<{ key: unknown; doc_count: number }> } };
  error?: { reason?: string };
}

function timeFilter(since?: string): Record<string, unknown> | null {
  if (!since) return null;
  if (!DURATION_RE.test(since)) throw new Error(`invalid_since: ${since}`);
  return { range: { '@timestamp': { gte: `now-${since}` } } };
}

async function esSearch(body: unknown): Promise<EsResponse> {
  const base = config.elasticsearchUrl.replace(/\/+$/, '');
  const url = `${base}/${config.logIndexPattern}/_search`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`elasticsearch_unreachable: ${message}`);
  }

  const json = (await res.json()) as EsResponse;
  if (!res.ok) {
    throw new Error(`elasticsearch_error: ${json.error?.reason ?? `http_${res.status}`}`);
  }
  return json;
}

export async function searchLogs(filters: LogSearchFilters): Promise<LogSearchResult> {
  const termFields: Array<[string, unknown]> = [
    ['event', filters.event],
    ['error_code', filters.error_code],
    ['route', filters.route],
    ['path', filters.path],
    ['request_id', filters.request_id],
    ['level', filters.level],
    ['status_code', filters.status_code],
    ['query', filters.query],
  ];

  const filter: unknown[] = [];
  for (const [field, value] of termFields) {
    if (value !== undefined && value !== null && value !== '') {
      filter.push({ term: { [field]: value } });
    }
  }
  const t = timeFilter(filters.since);
  if (t) filter.push(t);

  const must: unknown[] = [];
  if (filters.message) must.push({ match: { error_message: filters.message } });

  const size = Math.min(Math.max(filters.size ?? 20, 1), 100);

  const json = await esSearch({
    size,
    sort: [{ '@timestamp': 'desc' }],
    query: { bool: { filter, ...(must.length ? { must } : {}) } },
  });

  return {
    total: json.hits?.total?.value ?? 0,
    hits: (json.hits?.hits ?? []).map((h) => h._source ?? {}),
  };
}

export async function aggregateLogs(spec: LogAggSpec): Promise<LogAggResult> {
  if (!spec.field) throw new Error('aggregate_logs requires a field');

  const filter: unknown[] = [];
  const termFields: Array<[string, unknown]> = [
    ['event', spec.event],
    ['route', spec.route],
    ['error_code', spec.error_code],
  ];
  for (const [field, value] of termFields) {
    if (value !== undefined && value !== null && value !== '') {
      filter.push({ term: { [field]: value } });
    }
  }
  const t = timeFilter(spec.since);
  if (t) filter.push(t);

  const size = Math.min(Math.max(spec.size ?? 10, 1), 50);

  const json = await esSearch({
    size: 0,
    query: { bool: { filter } },
    aggs: { group: { terms: { field: spec.field, size } } },
  });

  return {
    total: json.hits?.total?.value ?? 0,
    buckets: json.aggregations?.group?.buckets ?? [],
  };
}
