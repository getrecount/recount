import type { NextFunction, Request, Response } from 'express';
import z from 'zod';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { getIngestFailures } from '@/services/ingestFailures';

const DEVELOPER_ROLES = new Set(['owner', 'admin', 'developer']);

const querySchema = z.object({
  page: z.coerce.number().int().positive().default(1)
});

export default async function ingestFailuresController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const role = req.recountTeamRole;
    if (!role || !DEVELOPER_ROLES.has(role)) {
      throw new ApiError('Forbidden', 'Insufficient permissions');
    }

    const { page } = querySchema.parse(req.query);
    const result = await getIngestFailures(req.recountProject!.id, page);
    res.json(buildSuccessResponse(result.data, result.meta));
  } catch (err) {
    next(err);
  }
}
