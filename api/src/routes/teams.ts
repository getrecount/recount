import { Router } from 'express';

import authUser from '@/middleware/authUser';
import loadTeam from '@/middleware/loadTeam';
import {
  createController,
  listController,
  updateController,
  deleteController,
  listMembersController,
  updateMemberController,
  removeMemberController,
  revokeInvitationController,
  inviteMemberController
} from '@/controllers/teams';
import { activityController } from '@/controllers/projects';
import { getEntitlementsController } from '@/controllers/entitlements';
import teamPortalsRouter from '@/routes/teamPortals';
import projectRouter from '@/routes/project';
import projectsRouter from '@/routes/projects';

// Under /teams so a slug never collides with the API's top-level routes.
const router = Router();

// Most specific first: each router authorizes every request that reaches it.
router.use('/:teamSlug/projects/:projectSlug', projectRouter);
router.use('/:teamSlug/projects', projectsRouter);

router.use(authUser);

router.post('/', createController);
router.get('/', listController);
router.patch('/:teamSlug', loadTeam, updateController);
router.delete('/:teamSlug', loadTeam, deleteController);
router.get('/:teamSlug/members', loadTeam, listMembersController);
router.get('/:teamSlug/entitlements', loadTeam, getEntitlementsController);
router.get('/:teamSlug/project-activity', loadTeam, activityController);
router.patch('/:teamSlug/members/:userId', loadTeam, updateMemberController);
router.delete('/:teamSlug/members/:userId', loadTeam, removeMemberController);
router.post('/:teamSlug/invitations', loadTeam, inviteMemberController);
router.delete(
  '/:teamSlug/invitations/:invitationId',
  loadTeam,
  revokeInvitationController
);

router.use('/:teamSlug/portals', teamPortalsRouter);

export default router;
