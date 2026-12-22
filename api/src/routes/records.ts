import { Router } from 'express';

import authUser from '@/middleware/authUser';
import loadProject from '@/middleware/loadProject';
import checkFeature from '@/middleware/checkFeature';
import { requireManagerTo } from '@/middleware/requireManager';
import {
  calculationCatalogController,
  createRecordSetController,
  deleteRecordSetController,
  getRecordSetController,
  listRecordSetsController,
  previewRecordSetController,
  sampleTraceController,
  teamExportController,
  teamQueryRecordsController,
  teamRecordController,
  teamRecordSetsController,
  updateRecordSetController
} from '@/controllers/records';

const requireRecordSetManager = requireManagerTo('manage record sets');

// Changing a set (which can purge records or expose fields to a portal) is
// for owners and admins.
export const recordSetsRouter = Router({ mergeParams: true });

recordSetsRouter.use(authUser, loadProject, checkFeature('auditRecords'));
recordSetsRouter.get('/', listRecordSetsController);
recordSetsRouter.post('/', requireRecordSetManager, createRecordSetController);
recordSetsRouter.post('/preview', previewRecordSetController);
recordSetsRouter.post('/sample', sampleTraceController);
recordSetsRouter.post('/calculations', calculationCatalogController);
recordSetsRouter.get('/:recordSetId', getRecordSetController);
recordSetsRouter.patch(
  '/:recordSetId',
  requireRecordSetManager,
  updateRecordSetController
);
recordSetsRouter.delete(
  '/:recordSetId',
  requireRecordSetManager,
  deleteRecordSetController
);

export const recordsRouter = Router({ mergeParams: true });

recordsRouter.use(authUser, loadProject, checkFeature('auditRecords'));
recordsRouter.get('/', teamRecordSetsController);
recordsRouter.post('/exports', teamExportController);
recordsRouter.post('/:recordSetId/query', teamQueryRecordsController);
recordsRouter.get('/:recordSetId/:traceId', teamRecordController);
