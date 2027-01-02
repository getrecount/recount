import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  addComment,
  deleteComment,
  getIssue,
  listIssues,
  setIssueStatus
} from '@/services/issues';

const status = z.enum(['open', 'resolved', 'muted']);

const listQuery = z.object({
  status: status.default('open'),
  page: z.coerce.number().int().positive().default(1)
});

const updateSchema = z.object({
  ids: z.array(z.uuid()).min(1, 'Choose an issue').max(100),
  status
});

const issueParams = z.object({ issueId: z.uuid() });

const commentParams = issueParams.extend({
  commentId: z.coerce.number().int().positive()
});

const commentSchema = z.object({
  body: z.string().trim().min(1, 'Write a comment').max(2000)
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
    const { issueId } = issueParams.parse(req.params);
    const { id, timezone } = req.recountProject!;
    const issue = await getIssue(id, issueId, {
      timezone,
      userId: req.recountUser!.id
    });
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
    const { ids, status } = updateSchema.parse(req.body);
    const found = await setIssueStatus(req.recountProject!.id, ids, {
      status,
      userId: req.recountUser!.id
    });
    if (found.length === 0) {
      throw new ApiError('NotFound', 'Issue not found');
    }
    res.json(buildSuccessResponse({ ids: found }));
  } catch (err) {
    next(err);
  }
}

export async function addCommentController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { issueId } = issueParams.parse(req.params);
    const { body } = commentSchema.parse(req.body);
    const added = await addComment(req.recountProject!.id, issueId, {
      body,
      userId: req.recountUser!.id
    });
    if (!added) {
      throw new ApiError('NotFound', 'Issue not found');
    }
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}

export async function deleteCommentController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { issueId, commentId } = commentParams.parse(req.params);
    const deleted = await deleteComment(
      req.recountProject!.id,
      issueId,
      commentId,
      req.recountUser!.id
    );
    if (!deleted) {
      throw new ApiError('NotFound', 'Comment not found');
    }
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}
