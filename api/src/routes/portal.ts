import { Router } from 'express';

import tracesRouter from '@/routes/traces';
import portalReportsRouter from '@/routes/portalReports';
import portalRecordsRouter from '@/routes/portalRecords';
import publicBrandingRouter from '@/routes/publicBranding';
import { loadPortalAccess } from '@/middleware/loadProjectAccess';
import loadProjectAccess from '@/middleware/loadProjectAccess';
import {
  getPortalBrandingController,
  getPortalOverviewController,
  getPortalProjectController,
  getPortalStatusController
} from '@/controllers/portalHome';

// All portal-scoped routes, for both portal members and previewing team
// members. Add new portal resources here, not in index.ts.
const router = Router({ mergeParams: true });

router.get('/portal-branding', loadPortalAccess, getPortalBrandingController);
router.get('/overview', loadPortalAccess, getPortalOverviewController);
router.get('/status', loadPortalAccess, getPortalStatusController);
// Unauthenticated.
router.use('/public-branding', publicBrandingRouter);

const projectRouter = Router({ mergeParams: true });
projectRouter.get('/', loadProjectAccess, getPortalProjectController);
projectRouter.use('/traces', tracesRouter);
projectRouter.use('/reports', portalReportsRouter);
projectRouter.use('/records', portalRecordsRouter);
router.use('/projects/:portalProjectSlug', projectRouter);

export default router;
