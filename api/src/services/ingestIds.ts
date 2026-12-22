import { createHash, randomUUID } from 'node:crypto';

import ApiError from '@/ApiError';
import type { IngestIds } from './ingest';

// RFC 9562 name-based UUID namespace. Fixed: changing it would give retried
// uploads new trace IDs.
const NAMESPACE = Buffer.from('6f1d4a52c3b84e0f9a7d2b5e8c1f3a64', 'hex');

// A version 5 UUID: the SHA-1 of the namespace and name.
function nameBasedUuid(name: string): string {
  const bytes = createHash('sha1')
    .update(NAMESPACE)
    .update(name)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// 1-255 visible ASCII characters.
const KEY = /^[\x21-\x7e]{1,255}$/;

// With an Idempotency-Key, IDs are derived from it, the project and sandbox, so
// a retried upload gets the same IDs and the worker's insert is a no-op. Without
// one, every upload is a new trace.
export function ingestIds(input: {
  projectId: string;
  sandbox: boolean;
  idempotencyKey: string | undefined;
  spanCount: number;
}): IngestIds {
  const { idempotencyKey: key, spanCount } = input;
  if (key === undefined) {
    return {
      traceId: randomUUID(),
      spanIds: Array.from({ length: spanCount }, () => randomUUID())
    };
  }
  if (!KEY.test(key)) {
    throw new ApiError(
      'BadRequest',
      'Idempotency-Key must be 1 to 255 visible ASCII characters'
    );
  }
  const traceId = nameBasedUuid(
    `trace\n${input.projectId}\n${input.sandbox ? 'sandbox' : 'live'}\n${key}`
  );
  return {
    traceId,
    spanIds: Array.from({ length: spanCount }, (_, i) =>
      nameBasedUuid(`span\n${traceId}\n${i}`)
    )
  };
}
