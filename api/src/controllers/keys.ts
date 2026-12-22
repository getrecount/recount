import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { createApiKey, getProjectApiKeys, revokeApiKey } from '@/services/keys';
import { keyName } from '@/utils/zod';

const keyIdSchema = z.object({ keyId: z.uuid() });

const KEY_ROLES = ['owner', 'admin', 'developer'] as const;
type KeyRole = (typeof KEY_ROLES)[number];

function assertKeyAccess(role: string | undefined): asserts role is KeyRole {
  if (!KEY_ROLES.includes(role as KeyRole)) {
    throw new ApiError(
      'Forbidden',
      'Only owners, admins, and developers can manage API keys'
    );
  }
}

export async function createController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertKeyAccess(req.recountTeamRole);
    const { name, sandbox } = z
      .object({ name: keyName, sandbox: z.boolean() })
      .parse(req.body);
    const key = await createApiKey(req.recountProject!.id, name, sandbox);
    res.status(201).json(buildSuccessResponse(key));
  } catch (err) {
    next(err);
  }
}

export async function listController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertKeyAccess(req.recountTeamRole);
    const keys = await getProjectApiKeys(req.recountProject!.id);
    res.json(buildSuccessResponse(keys));
  } catch (err) {
    next(err);
  }
}

export async function revokeController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    assertKeyAccess(req.recountTeamRole);
    const { keyId } = keyIdSchema.parse(req.params);
    const deleted = await revokeApiKey(keyId, req.recountProject!.id);
    if (!deleted) {
      throw new ApiError('NotFound', 'API key not found');
    }
    res.json(buildSuccessResponse(deleted));
  } catch (err) {
    next(err);
  }
}
