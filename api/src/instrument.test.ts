import { describe, test, expect } from 'vitest';
import { ZodError } from 'zod';

import ApiError from './ApiError';
import {
  scrubRequest,
  shouldReportError,
  tracesSampler,
  TRACES_SAMPLE_RATE,
  type SamplingContext
} from './instrument';

describe('scrubRequest', () => {
  test('removes credentials and the body from the request', () => {
    const event = scrubRequest({
      request: {
        url: 'https://api.example.com/invitations/token/s3cr3t/accept?ref=x',
        query_string: 'ref=x',
        data: '{"name":"s3cr3t"}',
        cookies: { __session: 'jwt' },
        headers: {
          Authorization: 'Bearer jwt',
          cookie: '__session=jwt',
          'x-api-key': 'rc_live_key',
          'x-origin-verify': 'cloudfront-secret',
          'user-agent': 'recount-sdk/1.0'
        }
      }
    });
    expect(event.request).toEqual({
      url: 'https://api.example.com/invitations/token/[redacted]/accept',
      headers: { 'user-agent': 'recount-sdk/1.0' }
    });
  });

  test('removes credentials from the trace attributes', () => {
    const event = scrubRequest({
      contexts: {
        trace: {
          trace_id: 't',
          span_id: 's',
          data: {
            'url.full':
              'https://api.example.com/invitations/token/s3cr3t/accept?ref=x',
            'url.path': '/invitations/token/s3cr3t/accept',
            'url.query': 'ref=x',
            'http.request.header.cookie': ['__session=jwt'],
            'http.request.header.x-origin-verify': ['cloudfront-secret'],
            'http.request.header.user-agent': ['recount-sdk/1.0']
          }
        }
      }
    });
    expect(event.contexts?.trace?.data).toEqual({
      'url.full': 'https://api.example.com/invitations/token/[redacted]/accept',
      'url.path': '/invitations/token/[redacted]/accept',
      'http.request.header.user-agent': ['recount-sdk/1.0']
    });
  });

  test('leaves events without a request alone', () => {
    const event = { message: 'boom' };
    expect(scrubRequest(event)).toEqual({ message: 'boom' });
  });
});

describe('tracesSampler', () => {
  const sample = (target: string) =>
    tracesSampler({
      name: `GET ${target}`,
      attributes: { 'url.path': target },
      inheritOrSampleWith: () => 0
    } as SamplingContext);

  test('skips health checks and uptime probes', () => {
    expect(sample('/health')).toBe(0);
    expect(sample('/')).toBe(0);
  });

  test('samples everything else', () => {
    expect(sample('/ingest')).toBe(TRACES_SAMPLE_RATE);
    expect(sample('/teams/acme')).toBe(TRACES_SAMPLE_RATE);
  });
});

describe('shouldReportError', () => {
  test('reports unexpected errors only', () => {
    expect(shouldReportError(new Error('boom'))).toBe(true);
    expect(shouldReportError(new ApiError('NotFound', 'Not found'))).toBe(
      false
    );
    expect(shouldReportError(new ZodError([]))).toBe(false);
    expect(
      shouldReportError(
        Object.assign(new Error('too big'), { type: 'entity.too.large' })
      )
    ).toBe(false);
  });

  test('reports a 4xx from another service, which is our mistake', () => {
    expect(
      shouldReportError(Object.assign(new Error('Forbidden'), { status: 403 }))
    ).toBe(true);
  });
});
