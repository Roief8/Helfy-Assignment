import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { randomUUID } from 'crypto';
import { config } from './config.js';
import { initSchema } from './db.js';
import { HttpError } from './util.js';
import authRouter from './routes/auth.js';
import productsRouter from './routes/products.js';
import cartRouter from './routes/cart.js';
import checkoutRouter from './routes/checkout.js';
import paymentRouter from './routes/payment.js';
import ordersRouter from './routes/orders.js';
import { metricsMiddleware, metricsRegistry } from './metrics.js';
import { logStructured } from './log.js';

const app = express();
app.use(cors());
app.use(express.json());

function elapsedMs(start: bigint): number {
  return Math.round((Number(process.hrtime.bigint() - start) / 1e6) * 100) / 100;
}

function requestRouteLabel(req: Request): string {
  const routePath = req.route?.path;
  if (typeof routePath === 'string') return `${req.baseUrl}${routePath}`;
  if (Array.isArray(routePath)) return `${req.baseUrl}${routePath.join('|')}`;
  if (req.path === '/healthz') return '/healthz';
  if (req.path === '/metrics') return '/metrics';
  return 'unmatched';
}

app.use((req, res, next) => {
  const incomingRequestId = req.header('x-request-id')?.trim();
  const requestId = incomingRequestId || randomUUID();
  res.locals['requestId'] = requestId;
  res.setHeader('x-request-id', requestId);
  next();
});
app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    if (req.path === '/metrics') return;

    logStructured('info', 'http_request', {
      request_id: res.locals['requestId'],
      method: req.method,
      route: requestRouteLabel(req),
      path: req.path,
      status_code: res.statusCode,
      latency_ms: elapsedMs(start),
      user_id: req.user?.id,
    });
  });
  next();
});
app.use(metricsMiddleware);

app.get('/healthz', (_req, res) => {
  res.json({ ok: true });
});

app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', metricsRegistry.contentType);
  res.end(await metricsRegistry.metrics());
});

app.use('/api/auth', authRouter);
app.use('/api/products', productsRouter);
app.use('/api/cart', cartRouter);
app.use('/api/checkout', checkoutRouter);
app.use('/api/payment', paymentRouter);
app.use('/api/orders', ordersRouter);

app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'not_found', path: req.path });
});

app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    logStructured(err.status >= 500 ? 'error' : 'warn', 'http_error', {
      request_id: res.locals['requestId'],
      method: req.method,
      route: requestRouteLabel(req),
      path: req.path,
      status_code: err.status,
      error_code: err.code,
      error_message: err.message,
      user_id: req.user?.id,
    });
    res.status(err.status).json({ error: err.code, message: err.message });
    return;
  }
  logStructured('error', 'http_error', {
    request_id: res.locals['requestId'],
    method: req.method,
    route: requestRouteLabel(req),
    path: req.path,
    status_code: 500,
    error_code: 'internal_error',
    error_message: err instanceof Error ? err.message : String(err),
    user_id: req.user?.id,
  });
  res.status(500).json({ error: 'internal_error' });
});

(async () => {
  await initSchema();
  app.listen(config.port, () => {
    logStructured('info', 'backend_started', {
      port: config.port,
    });
  });
})();
