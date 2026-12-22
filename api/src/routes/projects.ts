import { Router } from 'express';

import authUser from '@/middleware/authUser';
import loadTeam from '@/middleware/loadTeam';
import loadProject from '@/middleware/loadProject';
import loadProjectAccess from '@/middleware/loadProjectAccess';
import {
  createController,
  listController,
  getController,
  updateController,
  deleteController
} from '@/controllers/projects';

const router = Router({ mergeParams: true });

// Portal-accessible, so must be before router.use(authUser, loadTeam)
router.get('/:projectSlug', loadProjectAccess, getController);

router.use(authUser, loadTeam);

router.post('/', createController);
router.get('/', listController);
router.patch('/:projectSlug', loadProject, updateController);
router.delete('/:projectSlug', loadProject, deleteController);

export default router;
