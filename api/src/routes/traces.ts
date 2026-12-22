import { Router } from 'express';

import loadProjectAccess from '@/middleware/loadProjectAccess';
import {
  listController,
  getController,
  searchKeysController,
  environmentsController,
  deleteController,
  groupsController,
  groupSummaryController,
  groupRunsController,
  dailyController
} from '@/controllers/traces';
import {
  traceLookupRequestController,
  traceLookupsController
} from '@/controllers/lookups';
import { lookupSendLimit } from '@/routes/lookups';

const router = Router({ mergeParams: true });

router.get('/', loadProjectAccess, listController);
router.get('/groups', loadProjectAccess, groupsController);
router.get('/groups/summary', loadProjectAccess, groupSummaryController);
router.get('/groups/runs', loadProjectAccess, groupRunsController);
router.get('/daily', loadProjectAccess, dailyController);
router.get('/filters', loadProjectAccess, searchKeysController);
router.get('/environments', loadProjectAccess, environmentsController);
router.get('/:traceId', loadProjectAccess, getController);
router.delete('/:traceId', loadProjectAccess, deleteController);
router.get('/:traceId/lookups', loadProjectAccess, traceLookupsController);
router.get(
  '/:traceId/lookups/:lookupId',
  loadProjectAccess,
  lookupSendLimit,
  traceLookupRequestController
);

export default router;
