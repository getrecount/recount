import * as Sentry from '@sentry/node';
import { ZodError } from 'zod';

import ApiError from './ApiError';
import requestErrorStatus from './utils/requestErrorStatus';
import scrubUrl from './utils/scrubUrl';

// Loaded with `--import`: under ESM, Sentry must be set up before Express and
// http load to instrument them.

// Sentry strips some server-side, but they shouldn't leave the API at all.
const SECRET_HEADERS = new Set([
  'authorization',
  'cookie',
  'x-api-key',
  'x-origin-verify'
]);

const HEADER_ATTRIBUTE = 'http.request.header.';

// Traces repeat the request in their attributes.
function scrubAttributes(data: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(data)) {
    if (
      key === 'url.query' ||
      (key.startsWith(HEADER_ATTRIBUTE) &&
        SECRET_HEADERS.has(key.slice(HEADER_ATTRIBUTE.length).toLowerCase()))
    ) {
      delete data[key];
    } else if (
      (key === 'url.full' || key === 'url.path') &&
      typeof value === 'string'
    ) {
      data[key] = scrubUrl(value);
    }
  }
}

// Removes the body, which can be a customer's trace, along with secret headers,
// cookies, the query string and path tokens.
export function scrubRequest<T extends Sentry.Event>(event: T): T {
  const attributes = event.contexts?.trace?.data;
  if (attributes) {
    scrubAttributes(attributes);
  }
  const request = event.request;
  if (!request) {
    return event;
  }
  if (request.headers) {
    request.headers = Object.fromEntries(
      Object.entries(request.headers).filter(
        ([name]) => !SECRET_HEADERS.has(name.toLowerCase())
      )
    );
  }
  delete request.data;
  delete request.cookies;
  delete request.query_string;
  if (request.url) {
    request.url = scrubUrl(request.url);
  }
  return event;
}

// Health and uptime checks would only use up the quota.
const UNTRACED_PATHS = new Set(['/', '/health']);

export const TRACES_SAMPLE_RATE = 0.1;

// Deliberately ignores inheritOrSampleWith: callers' own Sentry trace
// headers would otherwise decide what we trace.

export type SamplingContext = Parameters<
  NonNullable<Sentry.NodeOptions['tracesSampler']>
>[0];

export function tracesSampler(context: SamplingContext): number {
  const path = context.attributes?.['url.path'];
  if (typeof path === 'string' && UNTRACED_PATHS.has(path)) {
    return 0;
  }
  return TRACES_SAMPLE_RATE;
}

// Errors the API answers with a 4xx on purpose aren't worth reporting.
export function shouldReportError(error: Error): boolean {
  return (
    !(error instanceof ApiError) &&
    !(error instanceof ZodError) &&
    requestErrorStatus(error) === null
  );
}

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV ?? 'development',
  enabled: process.env.NODE_ENV === 'production',
  integrations: [
    Sentry.expressIntegration({ shouldHandleError: shouldReportError })
  ],
  tracesSampler,
  // Streamed traces, the default, skip beforeSendTransaction and its scrubbing.
  traceLifecycle: 'static',
  beforeSend: scrubRequest,
  beforeSendTransaction: scrubRequest
});
