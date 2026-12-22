import { Router } from 'express';

import {
  mcpController,
  mcpMethodNotAllowedController,
  mcpUser
} from '@/controllers/mcp';
import { requireMcpToken } from '@/middleware/mcpAuth';

const router = Router();

router.post('/', requireMcpToken, mcpUser, mcpController);
router.get('/', mcpMethodNotAllowedController);
router.delete('/', mcpMethodNotAllowedController);

export default router;
