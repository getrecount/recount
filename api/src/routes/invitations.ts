import { Router } from 'express';

import authUser from '@/middleware/authUser';
import {
  listForUserController,
  getByTokenController,
  acceptController,
  declineController
} from '@/controllers/invitations';

const router = Router({ mergeParams: true });

router.get('/', authUser, listForUserController);
router.get('/token/:token', getByTokenController);
router.post('/token/:token/accept', authUser, acceptController);
router.post('/token/:token/decline', authUser, declineController);

export default router;
