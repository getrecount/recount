import { Router } from 'express';

import { resolvePortalHostController } from '@/controllers/portalHosts';

// Unauthenticated - see resolvePortalHostController.
const router = Router();

router.get('/:hostname', resolvePortalHostController);

export default router;
