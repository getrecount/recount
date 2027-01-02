import { Router } from 'express';

import authUser from '@/middleware/authUser';
import loadProject from '@/middleware/loadProject';
import { requireManagerTo } from '@/middleware/requireManager';
import {
  createController,
  deleteController,
  listController,
  updateController
} from '@/controllers/alertRules';

const router = Router({ mergeParams: true });
const requireManager = requireManagerTo('manage alert rules');

router.use(authUser, loadProject);
// Anyone on the team can see who is emailed.
router.get('/', listController);
router.post('/', requireManager, createController);
router.put('/:ruleId', requireManager, updateController);
router.delete('/:ruleId', requireManager, deleteController);

export default router;
