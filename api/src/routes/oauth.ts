import { Router } from 'express';

import authUser from '@/middleware/authUser';
import {
  approveConsentRequestController,
  denyConsentRequestController,
  getConsentRequestController,
  listConnectionsController,
  removeConnectionController
} from '@/controllers/oauth';

// Dashboard routes for MCP apps. The OAuth endpoints themselves are in
// middleware/mcpAuth.ts.
const router = Router();

router.use(authUser);
// Approving returns a code, so never cache.
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/requests/:requestId', getConsentRequestController);
router.post('/requests/:requestId/approve', approveConsentRequestController);
router.post('/requests/:requestId/deny', denyConsentRequestController);
router.get('/connections', listConnectionsController);
router.delete('/connections/:connectionId', removeConnectionController);

export default router;
