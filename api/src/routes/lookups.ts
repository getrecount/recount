import { Router } from 'express';
import type { Request } from 'express';

import authUser from '@/middleware/authUser';
import loadProject from '@/middleware/loadProject';
import rateLimit from '@/middleware/rateLimit';
import { requireManagerTo } from '@/middleware/requireManager';
import {
  createController,
  deleteController,
  listController,
  testController,
  updateController
} from '@/controllers/lookups';

// Each signed lookup becomes a request to the team's own system, so cap
// them per person, across trace views and tests.
export const lookupSendLimit = rateLimit({
  windowMs: 60_000,
  max: 30,
  key: (req: Request) => req.recountUser?.id ?? req.ip ?? 'unknown',
  message: 'Too many lookups. Try again in a minute.'
});

// Owners and admins only.
const router = Router({ mergeParams: true });

router.use(authUser, loadProject, requireManagerTo('manage lookups'));
router.get('/', listController);
router.post('/', createController);
router.patch('/:lookupId', updateController);
router.delete('/:lookupId', deleteController);
router.post('/:lookupId/test', lookupSendLimit, testController);

export default router;
