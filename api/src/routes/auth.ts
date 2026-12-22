import { Router } from 'express';

import rateLimit from '@/middleware/rateLimit';
import {
  requestCodeController,
  signOutController,
  verifyCodeController
} from '@/controllers/auth';

const router = Router();

// Limited per IP here as well as per email in the service.
router.post(
  '/code',
  rateLimit({ windowMs: 60_000, max: 10 }),
  requestCodeController
);
router.post(
  '/verify',
  rateLimit({ windowMs: 60_000, max: 30 }),
  verifyCodeController
);
router.post('/sign-out', signOutController);

export default router;
