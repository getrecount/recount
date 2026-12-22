import type { Entitlements } from 'db';

// In bytes. Also the limit for teams whose entitlements set none.
export const MAX_INGEST_BYTES = parseMaxIngestBytes(
  process.env.MAX_INGEST_BYTES
);

export function parseMaxIngestBytes(value: string | undefined): number {
  if (value === undefined || value === '') {
    return 512 * 1024;
  }
  const bytes = Number(value);
  if (!Number.isInteger(bytes) || bytes <= 0) {
    throw new Error(
      `MAX_INGEST_BYTES must be a whole number of bytes, not "${value}"`
    );
  }
  return bytes;
}

export function maxIngestBytesFor(e: Entitlements): number {
  return Math.min(e.maxIngestBytes ?? MAX_INGEST_BYTES, MAX_INGEST_BYTES);
}
