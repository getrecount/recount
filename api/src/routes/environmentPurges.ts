import { Router } from 'express';

import authUser from '@/middleware/authUser';
import loadProject from '@/middleware/loadProject';
import { requireManagerTo } from '@/middleware/requireManager';
import {
  confirmController,
  overviewController,
  previewController,
  requestController
} from '@/controllers/environmentPurges';

// Owners and admins only.
const router = Router({ mergeParams: true });

router.use(authUser, loadProject, requireManagerTo('purge environments'));
router.get('/', overviewController);
router.get('/preview', previewController);
router.post('/', requestController);
router.post('/:purgeId/confirm', confirmController);

export default router;
