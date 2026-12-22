import { Router } from 'express';

import loadTeam from '@/middleware/loadTeam';
import checkFeature from '@/middleware/checkFeature';
import {
  addPortalProjectController,
  createPortalController,
  deletePortalController,
  listPortalsController,
  portalFilesMiddleware,
  removePortalProjectController,
  requireManager,
  updatePortalController,
  updatePortalProjectController
} from '@/controllers/portals';
import {
  deletePortalMemberController,
  listPortalMembersController
} from '@/controllers/projectMembers';
import {
  createPortalApiKeyController,
  listPortalApiKeysController,
  revokePortalApiKeyController
} from '@/controllers/portalApiKeys';
import {
  createProjectInvitationController,
  listProjectInvitationsController,
  revokeProjectInvitationController
} from '@/controllers/projectInvitations';

// Portals belong to the team, not to any one project.
const router = Router({ mergeParams: true });

router.use(loadTeam, checkFeature('portals'));

router.get('/', listPortalsController);
router.post('/', requireManager, portalFilesMiddleware, createPortalController);
router.patch(
  '/:portalId',
  requireManager,
  portalFilesMiddleware,
  updatePortalController
);
router.delete('/:portalId', deletePortalController);

router.post('/:portalId/projects', addPortalProjectController);
router.patch(
  '/:portalId/projects/:portalProjectId',
  updatePortalProjectController
);
router.delete(
  '/:portalId/projects/:portalProjectId',
  removePortalProjectController
);

router.get('/:portalId/members', listPortalMembersController);
router.delete('/:portalId/members/:memberId', deletePortalMemberController);

router.get('/:portalId/invitations', listProjectInvitationsController);
router.post('/:portalId/invitations', createProjectInvitationController);
router.delete(
  '/:portalId/invitations/:invitationId',
  revokeProjectInvitationController
);

// Portal API keys.
router.get('/:portalId/api-keys', listPortalApiKeysController);
router.post('/:portalId/api-keys', createPortalApiKeyController);
router.delete('/:portalId/api-keys/:keyId', revokePortalApiKeyController);

export default router;
