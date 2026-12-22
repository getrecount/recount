import { afterEach, describe, expect, it, vi } from 'vitest';

import { LOOKUP_MAX_BYTES, sendLookup } from './sendLookup';

const request = {
  url: 'https://api.example.com/recount/customers/cus_42',
  token: 'signed.token.here'
};

const record = {
  title: 'Ada Lovelace',
  url: 'https://admin.example.com/customers/cus_42',
  sections: [{ label: 'Account', fields: [{ label: 'Plan', value: 'Gold' }] }]
};

function answer(body: BodyInit | null, init: ResponseInit = {}) {
  const fetchMock = vi.fn(async () => new Response(body, init));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function json(value: unknown, init: ResponseInit = {}) {
  return answer(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sendLookup', () => {
  it('asks the endpoint with the token, and nothing of the viewer’s', async () => {
    const fetchMock = json(record);
    await sendLookup(request);

    expect(fetchMock).toHaveBeenCalledWith(
      request.url,
      expect.objectContaining({
        method: 'GET',
        headers: {
          accept: 'application/json',
          authorization: 'Bearer signed.token.here'
        },
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'manual'
      })
    );
  });

  it('gives back the record it found', async () => {
    json(record);
    expect(await sendLookup(request)).toEqual({
      status: 'ok',
      title: 'Ada Lovelace',
      url: 'https://admin.example.com/customers/cus_42',
      sections: [
        { label: 'Account', fields: [{ label: 'Plan', value: 'Gold' }] }
      ],
      raw: record,
      durationMs: expect.any(Number)
    });
  });

  it('says when there is no such record', async () => {
    answer(null, { status: 404 });
    expect(await sendLookup(request)).toMatchObject({ status: 'not_found' });
  });

  it.each([
    [401, 'rejected'],
    [403, 'rejected'],
    [500, 'http']
  ])('tells an answer of %i apart', async (status, error) => {
    answer('nope', { status });
    expect(await sendLookup(request)).toMatchObject({
      status: 'error',
      error,
      httpStatus: status
    });
  });

  it("doesn't follow a redirect", async () => {
    // What a browser gives back for one, with redirect: 'manual'.
    const redirected = new Response(null, { status: 200 });
    Object.defineProperty(redirected, 'type', { value: 'opaqueredirect' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => redirected)
    );
    expect(await sendLookup(request)).toMatchObject({
      status: 'error',
      error: 'redirect',
      httpStatus: null
    });
  });

  it('says when the browser got no answer, as for CORS', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    expect(await sendLookup(request)).toMatchObject({
      status: 'error',
      error: 'unreachable'
    });
  });

  it('gives up on an endpoint that takes too long', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal!.addEventListener('abort', () =>
              reject(init.signal!.reason)
            );
          })
      )
    );
    expect(await sendLookup(request, { timeoutMs: 20 })).toMatchObject({
      status: 'error',
      error: 'timeout'
    });
  });

  it('lets the caller give up on it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal!.addEventListener('abort', () =>
              reject(init.signal!.reason)
            );
          })
      )
    );
    const controller = new AbortController();
    const sent = sendLookup(request, { signal: controller.signal });
    controller.abort();
    // Thrown, as fetch does, not returned as a lookup error.
    await expect(sent).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('gives up at once when the caller already has', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      init.signal!.throwIfAborted();
      return new Response('{}');
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      sendLookup(request, { signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('times out while the answer is still arriving', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = new ReadableStream({
          start(stream) {
            stream.enqueue(new TextEncoder().encode('{"sections":'));
            init.signal!.addEventListener('abort', () =>
              stream.error(init.signal!.reason)
            );
          }
        });
        return new Response(body, { status: 200 });
      })
    );
    expect(await sendLookup(request, { timeoutMs: 20 })).toMatchObject({
      status: 'error',
      error: 'timeout'
    });
  });

  it('reads no more than 256 KB', async () => {
    json({ ...record, padding: 'x'.repeat(LOOKUP_MAX_BYTES) });
    expect(await sendLookup(request)).toMatchObject({
      status: 'error',
      error: 'too_large'
    });
  });

  it('refuses an answer that says it is too large', async () => {
    answer('{}', {
      status: 200,
      headers: { 'content-length': String(LOOKUP_MAX_BYTES + 1) }
    });
    expect(await sendLookup(request)).toMatchObject({
      status: 'error',
      error: 'too_large'
    });
  });

  it("says when the answer isn't JSON", async () => {
    answer('<html>', { status: 200 });
    expect(await sendLookup(request)).toMatchObject({
      status: 'error',
      error: 'not_json',
      httpStatus: 200
    });
  });

  it('keeps what came back when it is not in the shape lookups show', async () => {
    json({ customer: 'unexpected' });
    expect(await sendLookup(request)).toMatchObject({
      status: 'error',
      error: 'invalid',
      raw: { customer: 'unexpected' }
    });
  });

  it('only links to a web page', async () => {
    json({ ...record, url: 'javascript:alert(1)' });
    expect(await sendLookup(request)).toMatchObject({
      status: 'error',
      error: 'invalid'
    });
  });
});
