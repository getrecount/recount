import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import { teamForPortalHostname } from '@/plugins';
import buildSuccessResponse from '@/utils/buildSuccessResponse';

const paramsSchema = z.object({ hostname: z.string().max(253) });

// Unauthenticated: the portal app asks on a hostname it doesn't recognise,
// before anything renders. Only hosts a plugin serves are known.
export async function resolvePortalHostController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { hostname } = paramsSchema.parse(req.params);
    const team = await teamForPortalHostname(hostname);
    if (!team) {
      throw new ApiError('NotFound', 'Not found');
    }
    res.json(buildSuccessResponse(team));
  } catch (err) {
    next(err);
  }
}
