import { Router } from 'express';

import loadProjectAccess from '@/middleware/loadProjectAccess';
import checkFeature from '@/middleware/checkFeature';
import {
  createPortalViewController,
  deletePortalViewController,
  listPortalViewsController,
  portalExportController,
  portalRecordsAccessController,
  portalQueryRecordsController,
  portalRecordController,
  portalRecordSetsController,
  updatePortalViewController
} from '@/controllers/records';

// A portal's Records area. A previewing team member can do all a member
// can, and their exports land in the portal's Reports.
const router = Router({ mergeParams: true });

router.use(loadProjectAccess, checkFeature('auditRecords'));

router.get('/', portalRecordSetsController);
router.get('/access', portalRecordsAccessController);
router.get('/views', listPortalViewsController);
router.post('/views', createPortalViewController);
router.patch('/views/:viewId', updatePortalViewController);
router.delete('/views/:viewId', deletePortalViewController);
router.post('/exports', portalExportController);
router.post('/:recordSetId/query', portalQueryRecordsController);
router.get('/:recordSetId/:traceId', portalRecordController);

export default router;
