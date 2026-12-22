import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({
  apiFetch: vi.fn(),
  projectApiPath: (team: string, project: string) =>
    `/teams/${team}/projects/${project}`
}));
vi.mock('./sendLookup', () => ({ sendLookup: vi.fn() }));

import { apiFetch } from './client';
import { runTraceLookup, testLookup } from './lookups';
import { sendLookup } from './sendLookup';

const signed = { url: 'https://api.example.com/orders/ord_1', token: 'jwt' };
const notFound = { status: 'not_found' as const, durationMs: 4 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sendLookup).mockResolvedValue(notFound);
});

describe('runTraceLookup', () => {
  it('sends the request Recount signed from this browser', async () => {
    vi.mocked(apiFetch).mockResolvedValue({ data: signed });
    const signal = new AbortController().signal;

    const result = await runTraceLookup(
      'session',
      { teamSlug: 'acme', projectSlug: 'alpha', traceId: 't1', sandbox: false },
      'lookup-1',
      signal
    );

    expect(result).toEqual(notFound);
    expect(sendLookup).toHaveBeenCalledWith(signed, { signal });
  });
});

describe('testLookup', () => {
  it('sends the test from this browser', async () => {
    const trace = { id: 't1', name: 'Signup', dateCreated: '2026-12-01' };
    vi.mocked(apiFetch).mockResolvedValue({
      data: { trace, request: signed }
    });
    expect(
      await testLookup('session', 'acme', 'alpha', 'lookup-1', 'staging')
    ).toEqual({ trace, result: notFound });
    expect(sendLookup).toHaveBeenCalledWith(signed);
  });

  it('sends nothing without a trace to test with', async () => {
    vi.mocked(apiFetch).mockResolvedValue({
      data: { trace: null, request: null }
    });
    expect(await testLookup('session', 'acme', 'alpha', 'lookup-1')).toEqual({
      trace: null,
      result: null
    });
    expect(sendLookup).not.toHaveBeenCalled();
  });
});
