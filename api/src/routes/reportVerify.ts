import { Router } from 'express';

import rateLimit from '@/middleware/rateLimit';
import { verifyReportController } from '@/controllers/reports';

const router = Router();

// Unauthenticated - see verifyReportController.
router.post(
  '/',
  rateLimit({ windowMs: 60_000, max: 30 }),
  verifyReportController
);

export default router;
