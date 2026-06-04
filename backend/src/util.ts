import type { NextFunction, Request, Response } from 'express';

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown;

export function asyncHandler(fn: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export class HttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message?: string) {
    super(message ?? code);
    this.status = status;
    this.code = code;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanPath(path: string): string {
  const withoutQuery = path.split('?')[0] || '/';
  const withoutTrailingSlash =
    withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, '') : withoutQuery;
  return withoutTrailingSlash || '/';
}

function inferRouteFromPath(path: string): string {
  const p = cleanPath(path);

  if (p === '/healthz' || p === '/metrics') return p;
  if (p === '/api/auth/signup') return p;
  if (p === '/api/auth/login') return p;
  if (p === '/api/auth/logout') return p;
  if (p === '/api/products') return p;
  if (/^\/api\/products\/[^/]+\/related$/.test(p)) return '/api/products/:id/related';
  if (/^\/api\/products\/[^/]+$/.test(p)) return '/api/products/:id';
  if (p === '/api/cart') return p;
  if (p === '/api/cart/items') return p;
  if (/^\/api\/cart\/items\/[^/]+$/.test(p)) return '/api/cart/items/:productId';
  if (p === '/api/checkout') return p;
  if (/^\/api\/checkout\/[^/]+$/.test(p)) return '/api/checkout/:orderId';
  if (p === '/api/payment') return p;
  if (p === '/api/orders') return p;
  if (/^\/api\/orders\/[^/]+$/.test(p)) return '/api/orders/:orderId';

  return 'unmatched';
}

export function normalizedRouteLabel(req: Request): string {
  const routePath = req.route?.path;
  if (typeof routePath === 'string') {
    const base = req.baseUrl || '';
    const route = routePath === '/' ? base || '/' : `${base}${routePath}`;
    const cleaned = cleanPath(route);
    if (cleaned !== '/') return cleaned;
  }

  if (Array.isArray(routePath)) {
    const joined = routePath.map((p) => cleanPath(`${req.baseUrl}${p}`)).join('|');
    if (joined && joined !== '/') return joined;
  }

  return inferRouteFromPath(req.originalUrl || req.path);
}
