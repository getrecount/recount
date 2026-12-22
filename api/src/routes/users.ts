import { Router } from 'express';

import authUser from '@/middleware/authUser';
import {
  getSelfController,
  updateSelfController,
  deleteAccountController
} from '@/controllers/users';
import { getMyProjectMembershipsController } from '@/controllers/projectMembers';

const router = Router();

router.use(authUser);

router.get('/self', getSelfController);
router.patch('/self', updateSelfController);
router.delete('/self', deleteAccountController);
router.get('/project-memberships', getMyProjectMembershipsController);

export default router;
