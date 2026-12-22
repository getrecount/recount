import * as Sentry from '@sentry/node';

// Loaded with `--import`: under ESM, Sentry must be set up before Express and
// http load to instrument them.

// Sentry strips some server-side, but they shouldn't leave the API at all.
const SECRET_HEADERS = new Set([
  'authorization',
  'cookie',
  'x-api-key',
  'x-origin-verify'
]);

// Removes secret headers, cookies, the query string and path tokens.
export function scrubRequest<T extends Sentry.Event>(event: T): T {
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
  delete request.cookies;
  delete request.query_string;
  if (request.url) {
    request.url = request.url
      .split('?')[0]
      .replace(/\/token\/[^/]+/, '/token/[redacted]');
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
  const target = context.attributes?.['http.target'];
  if (typeof target === 'string' && UNTRACED_PATHS.has(target.split('?')[0])) {
    return 0;
  }
  return TRACES_SAMPLE_RATE;
}

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.NODE_ENV ?? 'development',
  enabled: process.env.NODE_ENV === 'production',
  tracesSampler,
  debug: process.env.NODE_ENV !== 'production',
  beforeSend: scrubRequest,
  beforeSendTransaction: scrubRequest
});
