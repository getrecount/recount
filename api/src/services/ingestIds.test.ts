import { describe, expect, test } from 'vitest';

import { ingestIds } from './ingestIds';

// From Python's uuid.uuid5, an independent RFC 9562 implementation.
const FIXED_TRACE_ID = 'd2455b33-a066-5f88-bdcb-34d08e627958';

const base = { projectId: 'project-1', sandbox: false, spanCount: 3 };

describe('ingestIds', () => {
  test('derives version 5 UUIDs from the key, the same every time', () => {
    const ids = ingestIds({ ...base, idempotencyKey: 'key-1' });
    expect(ids).toEqual(ingestIds({ ...base, idempotencyKey: 'key-1' }));
    for (const id of [ids.traceId, ...ids.spanIds]) {
      expect(id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
    }
    expect(new Set([ids.traceId, ...ids.spanIds]).size).toBe(4);
  });

  // IDs are stored, so changing the derivation would give retries new trace IDs.
  test('keeps the derivation fixed', () => {
    expect(ingestIds({ ...base, idempotencyKey: 'key-1' }).traceId).toBe(
      FIXED_TRACE_ID
    );
  });

  test('gives each span its own ID, one per span', () => {
    expect(
      ingestIds({ ...base, idempotencyKey: 'k', spanCount: 0 }).spanIds
    ).toEqual([]);
    expect(
      ingestIds({ ...base, idempotencyKey: 'k', spanCount: 500 }).spanIds
    ).toHaveLength(500);
  });

  test('makes random IDs without a key', () => {
    const a = ingestIds({ ...base, idempotencyKey: undefined });
    const b = ingestIds({ ...base, idempotencyKey: undefined });
    expect(a.traceId).not.toBe(b.traceId);
    expect(a.spanIds).toHaveLength(3);
  });

  test('accepts a key of 255 visible ASCII characters', () => {
    expect(() =>
      ingestIds({ ...base, idempotencyKey: '~'.repeat(255) })
    ).not.toThrow();
  });
});
