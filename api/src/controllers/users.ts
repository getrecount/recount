import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { clearSessionCookie } from '@/services/session';
import { deleteUser, getDeleteEligibility, updateUser } from '@/services/users';

export async function getSelfController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const user = req.recountUser!;
    const ownedTeams = await getDeleteEligibility(user.id);
    res.json(buildSuccessResponse({ ...user, ownedTeams }));
  } catch (err) {
    next(err);
  }
}

export async function updateSelfController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { firstName, lastName } = z
      .object({
        firstName: z.string().min(1).max(50).trim(),
        lastName: z.string().min(1).max(50).trim()
      })
      .parse(req.body);

    const user = await updateUser(req.recountUser!.id, firstName, lastName);
    res.json(buildSuccessResponse(user));
  } catch (err) {
    next(err);
  }
}

export async function deleteAccountController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { resolveBlockers } = z
      .object({ resolveBlockers: z.boolean().default(false) })
      .parse(req.body);

    await deleteUser(req.recountUser!.id, resolveBlockers);
    clearSessionCookie(req, res);
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}
