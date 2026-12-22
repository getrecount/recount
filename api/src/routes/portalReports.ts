import { Router } from 'express';

import loadProjectAccess from '@/middleware/loadProjectAccess';
import checkFeature from '@/middleware/checkFeature';
import { downloadPortalReportFileController } from '@/controllers/records';
import {
  downloadPortalReportController,
  getPortalReportController,
  listPortalReportsController
} from '@/controllers/reports';

// Read-only, and only the portal's own reports.
const router = Router({ mergeParams: true });

router.use(loadProjectAccess, checkFeature('reports'));

router.get('/', listPortalReportsController);
router.get('/:reportId', getPortalReportController);
router.get('/:reportId/download', downloadPortalReportController);
router.get(
  '/:reportId/files/:fileId/download',
  downloadPortalReportFileController
);

export default router;
