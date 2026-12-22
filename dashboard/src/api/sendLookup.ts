import z from 'zod';

import type { LookupErrorKind, LookupRequest, LookupResult } from './lookups';

// Sent straight from the browser to the team's endpoint, so the record never
// passes through Recount and nothing is kept.

export const LOOKUP_TIMEOUT_MS = 5_000;
export const LOOKUP_MAX_BYTES = 256 * 1024;

const fieldValue = z.union([
  z.string().max(2000),
  z.number(),
  z.boolean(),
  z.null()
]);

// `url` is rendered as a link, so it must be http(s).
const responseSchema = z.object({
  title: z.string().max(200).nullish(),
  url: z
    .url({ protocol: /^https?$/ })
    .max(2048)
    .nullish(),
  sections: z
    .array(
      z.object({
        label: z.string().max(200).nullish(),
        fields: z
          .array(z.object({ label: z.string().max(200), value: fieldValue }))
          .max(100)
      })
    )
    .max(20)
});

class TooLarge extends Error {}

async function readBody(res: Response): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (declared > LOOKUP_MAX_BYTES) {
    throw new TooLarge();
  }
  if (!res.body) {
    return '';
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > LOOKUP_MAX_BYTES) {
      void reader.cancel();
      throw new TooLarge();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    all.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

// Aborting via `signal` throws, as fetch does, rather than returning a
// lookup error.
export async function sendLookup(
  request: LookupRequest,
  {
    signal,
    timeoutMs = LOOKUP_TIMEOUT_MS
  }: { signal?: AbortSignal; timeoutMs?: number } = {}
): Promise<LookupResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const failed = (
    error: LookupErrorKind,
    httpStatus: number | null = null,
    raw?: unknown
  ): LookupResult => ({
    status: 'error',
    error,
    httpStatus,
    ...(raw !== undefined && { raw }),
    durationMs: elapsed()
  });

  // Not AbortSignal.any: Safari only has it since 17.4.
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Lookup timed out', 'TimeoutError'));
  }, timeoutMs);
  const onAbort = () => controller.abort(signal?.reason);
  if (signal?.aborted) {
    onAbort();
  } else {
    signal?.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await send(request, controller.signal, {
      elapsed,
      failed,
      failure: (err) => {
        if (signal?.aborted) {
          throw err;
        }
        if (err instanceof TooLarge) {
          return failed('too_large');
        }
        // The browser can't tell network failure from CORS.
        return failed(timedOut ? 'timeout' : 'unreachable');
      }
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

type Outcomes = {
  elapsed: () => number;
  failed: (
    error: LookupErrorKind,
    httpStatus?: number | null,
    raw?: unknown
  ) => LookupResult;
  // Rethrows the caller's own abort.
  failure: (err: unknown) => LookupResult;
};

async function send(
  request: LookupRequest,
  aborted: AbortSignal,
  { elapsed, failed, failure }: Outcomes
): Promise<LookupResult> {
  let res: Response;
  try {
    res = await fetch(request.url, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${request.token}`
      },
      // The token identifies the caller; send no cookies or referrer.
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'manual',
      cache: 'no-store',
      signal: aborted
    });
  } catch (err) {
    return failure(err);
  }

  // Redirects aren't followed, and opaque ones reveal nothing.
  if (res.type === 'opaqueredirect') {
    return failed('redirect');
  }
  const { status } = res;
  if (status === 404) {
    return { status: 'not_found', durationMs: elapsed() };
  }
  if (status >= 300 && status < 400) {
    return failed('redirect', status);
  }
  if (status === 401 || status === 403) {
    return failed('rejected', status);
  }
  if (status < 200 || status >= 300) {
    return failed('http', status);
  }

  let text: string;
  try {
    text = await readBody(res);
  } catch (err) {
    return failure(err);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return failed('not_json', status);
  }
  const parsed = responseSchema.safeParse(raw);
  if (!parsed.success) {
    return failed('invalid', status, raw);
  }
  return {
    status: 'ok',
    title: parsed.data.title ?? null,
    url: parsed.data.url ?? null,
    sections: parsed.data.sections.map((s) => ({
      label: s.label ?? null,
      fields: s.fields
    })),
    raw,
    durationMs: elapsed()
  };
}
