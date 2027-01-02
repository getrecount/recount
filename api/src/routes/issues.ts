import { Router } from 'express';

import authUser from '@/middleware/authUser';
import loadProject from '@/middleware/loadProject';
import {
  addCommentController,
  deleteCommentController,
  getIssueController,
  listIssuesController,
  updateIssuesController
} from '@/controllers/issues';

// Anyone on the team, not portal members: labels come from spans a portal may
// not be shown.
const router = Router({ mergeParams: true });

router.use(authUser, loadProject);
router.get('/', listIssuesController);
router.patch('/', updateIssuesController);
router.get('/:issueId', getIssueController);
router.post('/:issueId/comments', addCommentController);
router.delete('/:issueId/comments/:commentId', deleteCommentController);

export default router;
