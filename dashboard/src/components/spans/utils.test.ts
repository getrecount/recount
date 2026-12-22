import { describe, it, expect } from 'vitest';

import {
  buildCurlCommand,
  buildPostmanCollection,
  dbTarget,
  httpMethodChip,
  httpSpanMeta,
  httpStatusChip,
  httpStatusColor
} from './utils';
import type { Span } from '@/types/trace';

function makeSpan(overrides: object = {}): Span {
  return {
    id: '1',
    type: 'json',
    name: 'test',
    input: null,
    output: null,
    durationMs: null,
    order: 0,
    metadata: null,
    ...overrides
  } as Span;
}

describe('dbTarget', () => {
  it('returns null when type is not db', () => {
    expect(dbTarget(makeSpan({ type: 'json' }))).toBeNull();
  });

  it('returns null when db span has no metadata', () => {
    expect(dbTarget(makeSpan({ type: 'db', metadata: null }))).toBeNull();
  });

  it('returns collection when present', () => {
    expect(
      dbTarget(makeSpan({ type: 'db', metadata: { collection: 'users' } }))
    ).toBe('users');
  });

  it('returns table when no collection', () => {
    expect(
      dbTarget(makeSpan({ type: 'db', metadata: { table: 'events' } }))
    ).toBe('events');
  });

  it('prefers collection over table', () => {
    expect(
      dbTarget(
        makeSpan({
          type: 'db',
          metadata: { collection: 'logs', table: 'events' }
        })
      )
    ).toBe('logs');
  });
});

describe('httpSpanMeta', () => {
  it('extracts method, url, and status from input/output', () => {
    const span = makeSpan({
      type: 'http',
      input: { method: 'POST', url: 'https://api.example.com/v1' },
      output: { status: 201 }
    });
    expect(httpSpanMeta(span)).toEqual({
      method: 'POST',
      url: 'https://api.example.com/v1',
      status: 201
    });
  });

  it('returns empty strings and null status when input/output are null', () => {
    expect(httpSpanMeta(makeSpan())).toEqual({
      method: '',
      url: '',
      status: null
    });
  });

  it('returns null status when output has no status field', () => {
    const span = makeSpan({ output: { body: 'ok' } });
    expect(httpSpanMeta(span)).toMatchObject({ status: null });
  });

  it('returns empty strings when input is an array', () => {
    const span = makeSpan({ input: [1, 2, 3] });
    expect(httpSpanMeta(span)).toMatchObject({ method: '', url: '' });
  });
});

describe('httpStatusColor', () => {
  it('returns success for 2xx', () => {
    expect(httpStatusColor(200)).toBe('text-success');
    expect(httpStatusColor(201)).toBe('text-success');
  });

  it('returns warning for 4xx', () => {
    expect(httpStatusColor(400)).toBe('text-warning');
    expect(httpStatusColor(404)).toBe('text-warning');
  });

  it('returns danger for 5xx', () => {
    expect(httpStatusColor(500)).toBe('text-danger');
    expect(httpStatusColor(503)).toBe('text-danger');
  });

  it('returns success for 3xx', () => {
    expect(httpStatusColor(301)).toBe('text-success');
  });
});

describe('httpStatusChip', () => {
  it('tracks the same bands as httpStatusColor', () => {
    expect(httpStatusChip(200)).toBe('bg-success-muted text-success');
    expect(httpStatusChip(404)).toBe('bg-warning-muted text-warning');
    expect(httpStatusChip(500)).toBe('bg-danger-muted text-danger');
  });
});

describe('httpMethodChip', () => {
  it('colors methods by side effect', () => {
    expect(httpMethodChip('GET')).toBe('bg-info-muted text-info');
    expect(httpMethodChip('POST')).toBe('bg-success-muted text-success');
    expect(httpMethodChip('PATCH')).toBe('bg-warning-muted text-warning');
    expect(httpMethodChip('DELETE')).toBe('bg-danger-muted text-danger');
  });

  it('is case insensitive and falls back for unknown methods', () => {
    expect(httpMethodChip('get')).toBe('bg-info-muted text-info');
    expect(httpMethodChip('TRACE')).toBe('bg-bg-overlay text-text-secondary');
  });
});

function makeHttpSpan(input: Record<string, unknown> = {}): Span {
  return makeSpan({
    type: 'http',
    input: { method: 'GET', url: '', ...input }
  });
}

describe('buildCurlCommand', () => {
  it('includes method and url', () => {
    const cmd = buildCurlCommand(
      makeHttpSpan({ method: 'POST', url: 'https://api.example.com/v1/users' })
    );
    expect(cmd).toContain('curl -X POST');
    expect(cmd).toContain("'https://api.example.com/v1/users'");
  });

  it('defaults to GET when method is missing', () => {
    const span = makeSpan({
      type: 'http',
      input: { url: 'https://example.com' }
    });
    expect(buildCurlCommand(span)).toContain('curl -X GET');
  });

  it('includes headers', () => {
    const cmd = buildCurlCommand(
      makeHttpSpan({
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        }
      })
    );
    expect(cmd).toContain("-H 'Content-Type: application/json'");
    expect(cmd).toContain("-H 'Accept: application/json'");
  });

  it('replaces redacted header values with REDACTED', () => {
    const cmd = buildCurlCommand(
      makeHttpSpan({
        headers: { Authorization: { __redacted: true } }
      })
    );
    expect(cmd).toContain("-H 'Authorization: REDACTED'");
    expect(cmd).not.toContain('__redacted');
  });

  it('omits body section when body is null', () => {
    const cmd = buildCurlCommand(makeHttpSpan({ body: null }));
    expect(cmd).not.toContain('--data');
  });

  it('uses --data with json-serialised body for json content type', () => {
    const cmd = buildCurlCommand(
      makeHttpSpan({ content_type: 'json', body: { name: 'alice' } })
    );
    expect(cmd).toContain("--data '");
    expect(cmd).toContain('"name"');
    expect(cmd).toContain('"alice"');
  });

  it('uses --data-urlencode for form content type', () => {
    const cmd = buildCurlCommand(
      makeHttpSpan({ content_type: 'form', body: { name: 'alice', age: '30' } })
    );
    expect(cmd).toContain("--data-urlencode 'name=alice'");
    expect(cmd).toContain("--data-urlencode 'age=30'");
  });

  it('uses --data for text content type', () => {
    const cmd = buildCurlCommand(
      makeHttpSpan({ content_type: 'text', body: 'hello world' })
    );
    expect(cmd).toContain("--data 'hello world'");
  });

  it('replaces redacted body values with ******', () => {
    const cmd = buildCurlCommand(
      makeHttpSpan({ body: { secret: { __redacted: true } } })
    );
    expect(cmd).toContain('"secret": "******"');
  });

  it('joins parts with line continuations', () => {
    const cmd = buildCurlCommand(
      makeHttpSpan({
        method: 'POST',
        url: 'https://example.com',
        headers: { Accept: '*/*' }
      })
    );
    expect(cmd).toContain(' \\\n');
  });
});

describe('buildPostmanCollection', () => {
  it('sets collection name and schema', () => {
    const col = buildPostmanCollection([], 'My Trace') as Record<
      string,
      unknown
    >;
    const info = col.info as Record<string, unknown>;
    expect(info.name).toBe('My Trace');
    expect(info.schema).toBe(
      'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
    );
  });

  it('produces one item per span', () => {
    const spans = [
      makeHttpSpan({ method: 'GET', url: 'https://example.com/a' }),
      makeHttpSpan({ method: 'POST', url: 'https://example.com/b' })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    expect((col.item as unknown[]).length).toBe(2);
  });

  it('uppercases the http method', () => {
    const spans = [
      makeHttpSpan({ method: 'post', url: 'https://example.com' })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const req = item.request as Record<string, unknown>;
    expect(req.method).toBe('POST');
  });

  it('parses url into protocol, host, and path', () => {
    const spans = [makeHttpSpan({ url: 'https://api.example.com/v1/users' })];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const url = (item.request as Record<string, unknown>).url as Record<
      string,
      unknown
    >;
    expect(url.protocol).toBe('https');
    expect(url.host).toEqual(['api', 'example', 'com']);
    expect(url.path).toEqual(['v1', 'users']);
    expect(url.raw).toBe('https://api.example.com/v1/users');
  });

  it('preserves query params in url', () => {
    const spans = [
      makeHttpSpan({ url: 'https://example.com/search?q=test&page=2' })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const url = (item.request as Record<string, unknown>).url as Record<
      string,
      unknown
    >;
    expect(url.query).toEqual([
      { key: 'q', value: 'test' },
      { key: 'page', value: '2' }
    ]);
  });

  it('falls back to raw-only url when url is not parseable', () => {
    const spans = [makeHttpSpan({ url: '/relative/path' })];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const url = (item.request as Record<string, unknown>).url as Record<
      string,
      unknown
    >;
    expect(url).toEqual({ raw: '/relative/path' });
  });

  it('maps headers to key/value/type objects', () => {
    const spans = [
      makeHttpSpan({ headers: { 'Content-Type': 'application/json' } })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const headers = (item.request as Record<string, unknown>)
      .header as unknown[];
    expect(headers).toContainEqual({
      key: 'Content-Type',
      value: 'application/json',
      type: 'text'
    });
  });

  it('replaces redacted header values with a variable reference', () => {
    const spans = [
      makeHttpSpan({ headers: { Authorization: { __redacted: true } } })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const headers = (item.request as Record<string, unknown>).header as Record<
      string,
      unknown
    >[];
    expect(headers[0].value).toBe('{{authorization}}');
  });

  it('adds collection variables for redacted header values', () => {
    const spans = [
      makeHttpSpan({ headers: { Authorization: { __redacted: true } } })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const vars = col.variable as Record<string, unknown>[];
    expect(vars).toContainEqual({
      key: 'authorization',
      value: '',
      type: 'string'
    });
  });

  it('adds collection variables for redacted body values', () => {
    const spans = [
      makeHttpSpan({
        content_type: 'json',
        body: { token: { __redacted: true } }
      })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const vars = col.variable as Record<string, unknown>[];
    expect(vars).toContainEqual({ key: 'token', value: '', type: 'string' });
    const item = (col.item as Record<string, unknown>[])[0];
    const body = (item.request as Record<string, unknown>).body as Record<
      string,
      unknown
    >;
    expect(body.raw).toContain('{{token}}');
  });

  it('deduplicates variables across spans', () => {
    const spans = [
      makeHttpSpan({ headers: { Authorization: { __redacted: true } } }),
      makeHttpSpan({ headers: { Authorization: { __redacted: true } } })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const vars = col.variable as Record<string, unknown>[];
    expect(vars.filter((v) => v.key === 'authorization').length).toBe(1);
  });

  it('omits variable block when no redacted values', () => {
    const spans = [makeHttpSpan({ headers: { Accept: '*/*' } })];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    expect(col.variable).toBeUndefined();
  });

  it('sets json body as raw mode with language json', () => {
    const spans = [
      makeHttpSpan({ content_type: 'json', body: { name: 'alice' } })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const body = (item.request as Record<string, unknown>).body as Record<
      string,
      unknown
    >;
    expect(body.mode).toBe('raw');
    expect(body.options).toEqual({ raw: { language: 'json' } });
    expect(body.raw).toContain('"name"');
  });

  it('sets form body as urlencoded mode', () => {
    const spans = [
      makeHttpSpan({ content_type: 'form', body: { name: 'alice' } })
    ];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const body = (item.request as Record<string, unknown>).body as Record<
      string,
      unknown
    >;
    expect(body.mode).toBe('urlencoded');
    expect(body.urlencoded).toContainEqual({
      key: 'name',
      value: 'alice',
      type: 'text'
    });
  });

  it('sets text body as raw mode without language option', () => {
    const spans = [makeHttpSpan({ content_type: 'text', body: 'hello world' })];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    const body = (item.request as Record<string, unknown>).body as Record<
      string,
      unknown
    >;
    expect(body.mode).toBe('raw');
    expect(body.raw).toBe('hello world');
    expect(body.options).toBeUndefined();
  });

  it('omits body when null', () => {
    const spans = [makeHttpSpan({ body: null })];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    expect((item.request as Record<string, unknown>).body).toBeUndefined();
  });

  it('sets item name from span name', () => {
    const spans = [makeSpan({ type: 'http', name: 'fetch users', input: {} })];
    const col = buildPostmanCollection(spans, 'trace') as Record<
      string,
      unknown
    >;
    const item = (col.item as Record<string, unknown>[])[0];
    expect(item.name).toBe('fetch users');
  });
});
