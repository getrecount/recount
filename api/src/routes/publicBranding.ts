import { Router } from 'express';

import { getPublicPortalBrandingController } from '@/controllers/publicBranding';

const router = Router({ mergeParams: true });

router.get('/', getPublicPortalBrandingController);

export default router;
