import { Router } from 'express';

import loadProjectAccess from '@/middleware/loadProjectAccess';
import ingestFailuresController from '@/controllers/ingestFailures';

const router = Router({ mergeParams: true });

router.get('/', loadProjectAccess, ingestFailuresController);

export default router;
