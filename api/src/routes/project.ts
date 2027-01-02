import { Router } from 'express';

import keysRouter from '@/routes/keys';
import tracesRouter from '@/routes/traces';
import ingestFailuresRouter from '@/routes/ingestFailures';
import reportsRouter from '@/routes/reports';
import { recordSetsRouter, recordsRouter } from '@/routes/records';
import sharedViewsRouter from '@/routes/sharedViews';
import environmentPurgesRouter from '@/routes/environmentPurges';
import lookupsRouter from '@/routes/lookups';
import issuesRouter from '@/routes/issues';
import alertRulesRouter from '@/routes/alertRules';

// Mounted in one place so the order is explicit (and tested).
const router = Router({ mergeParams: true });

router.use('/keys', keysRouter);
router.use('/traces', tracesRouter);
// Views are kept per portal and project.
router.use('/portals/:portalId/views', sharedViewsRouter);
router.use('/ingest-failures', ingestFailuresRouter);
router.use('/reports', reportsRouter);
router.use('/record-sets', recordSetsRouter);
router.use('/records', recordsRouter);
router.use('/environment-purges', environmentPurgesRouter);
router.use('/lookups', lookupsRouter);
router.use('/issues', issuesRouter);
router.use('/alert-rules', alertRulesRouter);

export default router;
