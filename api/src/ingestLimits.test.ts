import { describe, expect, test } from 'vitest';
import { UNLIMITED_ENTITLEMENTS } from 'db';

import { maxIngestBytesFor, parseMaxIngestBytes } from './ingestLimits';

describe('parseMaxIngestBytes', () => {
  test('defaults to 512 KB', () => {
    expect(parseMaxIngestBytes(undefined)).toBe(512 * 1024);
    expect(parseMaxIngestBytes('')).toBe(512 * 1024);
  });

  test('reads a whole number of bytes', () => {
    expect(parseMaxIngestBytes('1048576')).toBe(1048576);
  });

  test('refuses anything else, rather than taking no limit', () => {
    expect(() => parseMaxIngestBytes('1mb')).toThrow('MAX_INGEST_BYTES');
    expect(() => parseMaxIngestBytes('0')).toThrow('MAX_INGEST_BYTES');
    expect(() => parseMaxIngestBytes('1.5')).toThrow('MAX_INGEST_BYTES');
  });
});

describe('maxIngestBytesFor', () => {
  test("is the instance's limit for a team without one", () => {
    expect(maxIngestBytesFor(UNLIMITED_ENTITLEMENTS)).toBe(512 * 1024);
  });

  test("is the team's own when it's smaller", () => {
    expect(
      maxIngestBytesFor({ ...UNLIMITED_ENTITLEMENTS, maxIngestBytes: 1000 })
    ).toBe(1000);
  });

  test("never passes the instance's limit", () => {
    expect(
      maxIngestBytesFor({
        ...UNLIMITED_ENTITLEMENTS,
        maxIngestBytes: 4 * 1024 * 1024
      })
    ).toBe(512 * 1024);
  });
});
