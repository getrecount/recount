import express, { type Request } from 'express';

import { MAX_INGEST_BYTES } from '@/ingestLimits';

// Parses up to the instance's limit and records the size, so checkQuota can
// enforce the team's own limit.
export default express.json({
  limit: MAX_INGEST_BYTES,
  verify: (req, _res, buf) => {
    (req as Request).recountBodyBytes = buf.length;
  }
});
