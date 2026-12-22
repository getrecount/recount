import { Router } from 'express';

import checkQuota from '@/middleware/checkQuota';
import ingestController from '@/controllers/ingest';

// /ingest stays for older SDKs. A public contract: breaking changes need a
// /v2. A firewall in front that limits ingest separately must match both.
export const INGEST_PATHS = ['/ingest', '/v1/ingest'];

// Case-insensitive, like Express routing.
export function isIngestPath(path: string): boolean {
  const lower = path.toLowerCase();
  return INGEST_PATHS.some(
    (base) => lower === base || lower.startsWith(`${base}/`)
  );
}

const router = Router();

router.post('/', checkQuota, ingestController);

export default router;
