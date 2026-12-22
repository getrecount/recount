import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { teamPortalFromParams } from '@/controllers/projectMembers';
import { assertManager } from '@/middleware/requireManager';
import {
  createPortalApiKey,
  listPortalApiKeys,
  revokePortalApiKey
} from '@/services/portalApiKeys';

// Owners and admins only: a key reads everything the portal shows.

const createSchema = z.object({ name: z.string().trim().min(1).max(100) });
const keyParamsSchema = z.object({ keyId: z.uuid() });

const ACTION = 'manage portal API keys';

export async function listPortalApiKeysController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req, ACTION);
    const portal = await teamPortalFromParams(req);
    res.json(buildSuccessResponse(await listPortalApiKeys(portal.id)));
  } catch (err) {
    next(err);
  }
}

export async function createPortalApiKeyController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req, ACTION);
    const { name } = createSchema.parse(req.body);
    const portal = await teamPortalFromParams(req);
    const key = await createPortalApiKey({
      portalId: portal.id,
      name,
      createdBy: req.recountUser!.id
    });
    res.status(201).json(buildSuccessResponse(key));
  } catch (err) {
    next(err);
  }
}

export async function revokePortalApiKeyController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertManager(req, ACTION);
    const { keyId } = keyParamsSchema.parse(req.params);
    const portal = await teamPortalFromParams(req);
    if (!(await revokePortalApiKey(portal.id, keyId))) {
      throw new ApiError('NotFound', 'API key not found');
    }
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}
