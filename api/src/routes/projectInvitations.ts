import { Router } from 'express';

import authUser from '@/middleware/authUser';
import {
  getProjectInvitationByTokenController,
  acceptProjectInvitationController,
  declineProjectInvitationController
} from '@/controllers/projectInvitations';

const router = Router();

// Public
router.get('/token/:token', getProjectInvitationByTokenController);

router.post(
  '/token/:token/accept',
  authUser,
  acceptProjectInvitationController
);
router.post(
  '/token/:token/decline',
  authUser,
  declineProjectInvitationController
);

export default router;
