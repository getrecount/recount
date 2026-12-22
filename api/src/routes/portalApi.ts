import { Router } from 'express';

import authPortalApiKey, {
  loadPortalApiProject
} from '@/middleware/authPortalApiKey';
import checkFeature from '@/middleware/checkFeature';
import rateLimit from '@/middleware/rateLimit';
import {
  createExportController,
  downloadExportFileController,
  getExportController,
  getPortalController,
  getPortalProjectController
} from '@/controllers/portalApi';
import { getController, listController } from '@/controllers/traces';
import {
  downloadPortalReportFileController,
  portalQueryRecordsController,
  portalRecordController,
  portalRecordSetsController
} from '@/controllers/records';
import {
  downloadPortalReportController,
  getPortalReportController,
  listPortalReportsController
} from '@/controllers/reports';

// The Portal API: sees and does exactly what a portal member can. Responses
// are a public contract, so breaking changes need a /v2.
const router = Router();

router.use(
  authPortalApiKey,
  // Per key, so portals can't starve each other.
  rateLimit({
    windowMs: 60_000,
    max: 300,
    key: (req) => `portal-api-key:${req.recountPortalApiKey!.id}`
  })
);

router.get('/', getPortalController);

const projectRouter = Router({ mergeParams: true });
projectRouter.use(loadPortalApiProject);

projectRouter.get('/', getPortalProjectController);

projectRouter.get('/traces', listController);
projectRouter.get('/traces/:traceId', getController);

// Mounted at their own paths so each feature check only applies to its routes.
const recordsRouter = Router({ mergeParams: true });
recordsRouter.use(checkFeature('auditRecords'));
recordsRouter.get('/', portalRecordSetsController);
recordsRouter.post('/:recordSetId/query', portalQueryRecordsController);
recordsRouter.get('/:recordSetId/:traceId', portalRecordController);
projectRouter.use('/records', recordsRouter);

const exportsRouter = Router({ mergeParams: true });
exportsRouter.use(checkFeature('auditRecords'));
exportsRouter.post('/', createExportController);
exportsRouter.get('/:exportId', getExportController);
exportsRouter.get(
  '/:exportId/files/:fileId/download',
  downloadExportFileController
);
projectRouter.use('/exports', exportsRouter);

const reportsRouter = Router({ mergeParams: true });
reportsRouter.use(checkFeature('reports'));
reportsRouter.get('/', listPortalReportsController);
reportsRouter.get('/:reportId', getPortalReportController);
reportsRouter.get('/:reportId/download', downloadPortalReportController);
reportsRouter.get(
  '/:reportId/files/:fileId/download',
  downloadPortalReportFileController
);
projectRouter.use('/reports', reportsRouter);

router.use('/projects/:projectSlug', projectRouter);

export default router;
