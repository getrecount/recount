import { describe, test, expect } from 'vitest';

import {
  scrubRequest,
  tracesSampler,
  TRACES_SAMPLE_RATE,
  type SamplingContext
} from './instrument';

describe('scrubRequest', () => {
  test('removes credentials from the request', () => {
    const event = scrubRequest({
      request: {
        url: 'https://api.example.com/invitations/token/s3cr3t/accept?ref=x',
        query_string: 'ref=x',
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

  test('leaves events without a request alone', () => {
    const event = { message: 'boom' };
    expect(scrubRequest(event)).toEqual({ message: 'boom' });
  });
});

describe('tracesSampler', () => {
  const sample = (target: string) =>
    tracesSampler({
      name: `GET ${target}`,
      attributes: { 'http.target': target },
      inheritOrSampleWith: () => 0
    } as SamplingContext);

  test('skips health checks and uptime probes', () => {
    expect(sample('/health')).toBe(0);
    expect(sample('/health?x=1')).toBe(0);
    expect(sample('/')).toBe(0);
  });

  test('samples everything else', () => {
    expect(sample('/ingest')).toBe(TRACES_SAMPLE_RATE);
    expect(sample('/teams/acme')).toBe(TRACES_SAMPLE_RATE);
  });
});
