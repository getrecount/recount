import { Router } from 'express';

import authUser from '@/middleware/authUser';
import loadProject from '@/middleware/loadProject';
import checkFeature from '@/middleware/checkFeature';
import { requireManagerTo } from '@/middleware/requireManager';
import {
  createSharedViewController,
  deleteSharedViewController,
  listSharedViewsController,
  scheduleSharedViewController,
  updateSharedViewController
} from '@/controllers/records';

const requireViewManager = requireManagerTo("manage a portal's shared views");

// A portal's shared views. Changes are for owners and admins.
const router = Router({ mergeParams: true });

router.use(authUser, loadProject, checkFeature('auditRecords'));

router.get('/', listSharedViewsController);
router.post('/', requireViewManager, createSharedViewController);
router.patch('/:viewId', requireViewManager, updateSharedViewController);
router.delete('/:viewId', requireViewManager, deleteSharedViewController);
router.post(
  '/:viewId/schedule',
  requireViewManager,
  scheduleSharedViewController
);

export default router;
