import { Router } from 'express';

import authUser from '@/middleware/authUser';
import rateLimit from '@/middleware/rateLimit';
import loadProject from '@/middleware/loadProject';
import {
  createController,
  listController,
  revokeController
} from '@/controllers/keys';

const router = Router({ mergeParams: true });

// Tight, to slow credential enumeration.
router.use(rateLimit({ windowMs: 5 * 60_000, max: 30 }));

router.post('/', authUser, loadProject, createController);
router.get('/', authUser, loadProject, listController);
router.delete('/:keyId', authUser, loadProject, revokeController);

export default router;
