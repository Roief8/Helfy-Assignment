import type { Request, Response, NextFunction } from 'express';
import {
  collectDefaultMetrics,
  Counter,
  Histogram,
  Registry,
} from 'prom-client';

export const metricsRegistry = new Registry();

collectDefaultMetrics({
  register: metricsRegistry,
  prefix: 'shop_',
});

export const httpRequestDurationSeconds = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency by method, normalized route, and status code.',
  labelNames: ['method', 'route', 'status_code'] as const,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

export const checkoutDurationSeconds = new Histogram({
  name: 'checkout_duration_seconds',
  help: 'Checkout request latency, including cart validation, order creation, stock decrement, and cart clearing.',
  labelNames: ['status', 'error_code'] as const,
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
  registers: [metricsRegistry],
});

export const checkoutErrorsTotal = new Counter({
  name: 'checkout_errors_total',
  help: 'Checkout failures by business error code.',
  labelNames: ['error_code'] as const,
  registers: [metricsRegistry],
});

export const paymentProviderDurationSeconds = new Histogram({
  name: 'payment_provider_duration_seconds',
  help: 'Mock payment provider latency by provider and provider result.',
  labelNames: ['provider', 'status'] as const,
  buckets: [0.05, 0.1, 0.2, 0.3, 0.45, 0.6, 1, 2],
  registers: [metricsRegistry],
});

export const paymentProviderFailuresTotal = new Counter({
  name: 'payment_provider_failures_total',
  help: 'Mock payment provider declines by provider.',
  labelNames: ['provider'] as const,
  registers: [metricsRegistry],
});

export const dbQueryDurationSeconds = new Histogram({
  name: 'db_query_duration_seconds',
  help: 'Database query latency by bounded logical query name.',
  labelNames: ['query'] as const,
  buckets: [0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

export function errorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return 'internal_error';
}

function routeLabel(req: Request): string {
  const routePath = req.route?.path;
  if (typeof routePath === 'string') return `${req.baseUrl}${routePath}`;
  if (Array.isArray(routePath)) return `${req.baseUrl}${routePath.join('|')}`;
  if (req.path === '/healthz') return '/healthz';
  return 'unmatched';
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  if (req.path === '/metrics') {
    next();
    return;
  }

  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
    httpRequestDurationSeconds.observe(
      {
        method: req.method,
        route: routeLabel(req),
        status_code: String(res.statusCode),
      },
      durationSeconds
    );
  });
  next();
}
