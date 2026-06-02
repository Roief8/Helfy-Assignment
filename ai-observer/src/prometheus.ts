import { config } from './config.js';
import { resolveRange } from './time.js';

// Thin Prometheus HTTP client. Returns the parsed `data` block from the
// Prometheus API and throws a descriptive Error on transport or query failure,
// so the tools layer can hand the message back to the model for self-correction.

const TIMEOUT_MS = 8000;

export interface PromSeries {
  metric: Record<string, string>;
  value?: [number, string]; // instant (vector)
  values?: [number, string][]; // range (matrix)
}

export interface PromData {
  resultType: string; // "vector" | "matrix" | "scalar" | "string"
  result: PromSeries[];
}

interface PromEnvelope {
  status: 'success' | 'error';
  data?: PromData;
  errorType?: string;
  error?: string;
}

async function promFetch(path: string, params: Record<string, string>): Promise<PromData> {
  const url = new URL(path, config.prometheusUrl);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }

  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`prometheus_unreachable: ${message}`);
  }

  const body = (await res.json()) as PromEnvelope;
  if (body.status !== 'success' || !body.data) {
    throw new Error(`prometheus_error: ${body.error ?? `http_${res.status}`}`);
  }
  return body.data;
}

export async function queryInstant(promql: string): Promise<PromData> {
  return promFetch('/api/v1/query', { query: promql });
}

export async function queryRange(promql: string, window: string): Promise<PromData> {
  // Prometheus accepts RFC3339 timestamps, which resolveRange already produces.
  const { start, end, step } = resolveRange(window);
  return promFetch('/api/v1/query_range', { query: promql, start, end, step });
}
