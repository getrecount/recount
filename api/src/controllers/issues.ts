import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { getIssue, listIssues, setIssueStatus } from '@/services/issues';

const status = z.enum(['open', 'resolved', 'muted']);

const listQuery = z.object({
  status: status.default('open'),
  page: z.coerce.number().int().positive().default(1)
});

const updateSchema = z.object({
  ids: z.array(z.uuid()).min(1, 'Choose an issue').max(100),
  status,
  note: z.string().trim().max(500).optional()
});

export async function listIssuesController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const query = listQuery.parse(req.query);
    const { data, meta } = await listIssues(req.recountProject!.id, query);
    res.json(buildSuccessResponse(data, meta));
  } catch (err) {
    next(err);
  }
}

export async function getIssueController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { issueId } = z.object({ issueId: z.uuid() }).parse(req.params);
    const issue = await getIssue(req.recountProject!.id, issueId);
    if (!issue) {
      throw new ApiError('NotFound', 'Issue not found');
    }
    res.json(buildSuccessResponse(issue));
  } catch (err) {
    next(err);
  }
}

export async function updateIssuesController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { ids, status, note } = updateSchema.parse(req.body);
    const changed = await setIssueStatus(req.recountProject!.id, ids, {
      status,
      note: note || null,
      userId: req.recountUser!.id
    });
    if (changed.length === 0) {
      throw new ApiError('NotFound', 'Issue not found');
    }
    res.json(buildSuccessResponse({ ids: changed }));
  } catch (err) {
    next(err);
  }
}
