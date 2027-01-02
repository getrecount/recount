import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

import logger from '@/services/logger';
import scrubUrl from '@/utils/scrubUrl';

type MatchedRoute = { path: string };

// Secret route params (invitation tokens), kept out of the logged path.
const SECRET_PARAMS = new Set(['token']);

// The full route pattern, for grouping logs by endpoint. Express only keeps
// the matched route's own path and resets req.baseUrl after an error, so this
// runs as the route matches, swapping param values in req.baseUrl back for
// their names (relies on mergeParams). A value equal to a preceding path word
// (a team called "teams") can mis-group the log, never the request.
function routePattern(req: Request, route: MatchedRoute): string {
  const segments = req.baseUrl.split('/');
  let from = 0;
  for (const [name, value] of Object.entries(req.params ?? {})) {
    // Wildcard params are arrays, and never part of a mount.
    if (typeof value !== 'string') {
      continue;
    }
    const at = segments.indexOf(value, from);
    if (at === -1) {
      continue;
    }
    segments[at] = `:${name}`;
    from = at + 1;
  }
  return segments.join('/') + route.path;
}

// Strips the query string and secret params. scrubUrl alone covers the core's
// routes, even when none matched; the params cover plugins'.
function loggedPath(req: Request, secrets: Set<string>): string {
  const path = scrubUrl(req.originalUrl);
  if (secrets.size === 0) {
    return path;
  }
  return path
    .split('/')
    .map((segment) => (secrets.has(segment) ? '[redacted]' : segment))
    .join('/');
}

export default function httpLog(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const start = performance.now();
  // API Gateway's trace ID, to match requests and errors with AWS's logs.
  const requestId = req.get('x-amzn-trace-id') ?? randomUUID();
  res.locals.requestId = requestId;

  let route: MatchedRoute | undefined;
  let pattern: string | undefined;
  const secrets = new Set<string>();
  Object.defineProperty(req, 'route', {
    configurable: true,
    enumerable: true,
    get: () => route,
    set(value: MatchedRoute) {
      route = value;
      pattern = routePattern(req, value);
      for (const [name, param] of Object.entries(req.params ?? {})) {
        if (SECRET_PARAMS.has(name) && typeof param === 'string') {
          secrets.add(param);
        }
      }
    }
  });

  res.on('finish', () => {
    // Health checks would otherwise dominate the log.
    const level = req.path === '/health' ? 'debug' : 'info';
    logger.log(level, 'request', {
      requestId,
      method: req.method,
      path: loggedPath(req, secrets),
      route: pattern,
      status: res.statusCode,
      durationMs: Math.round(performance.now() - start),
      userId: req.recountUser?.id,
      projectId: req.recountProject?.id,
      ip: req.ip,
      userAgent: req.get('user-agent')
    });
  });
  next();
}
