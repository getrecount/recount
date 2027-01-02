import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  createAlertRule,
  deleteAlertRule,
  listAlertRules,
  updateAlertRule
} from '@/services/alertRules';

// Untrimmed, to match exactly as ingested. An empty list would match nothing,
// so it has to be null (all) instead.
const names = (max: number) =>
  z.array(z.string().min(1).max(max)).min(1).max(50).nullable();

const ruleSchema = z.object({
  level: z.enum(['warn', 'error']),
  environments: names(256),
  workflows: names(500),
  frequency: z.enum(['new', 'every']),
  recipients: z.array(z.uuid()).min(1, 'Choose someone to email').max(100)
});

const ruleParams = z.object({ ruleId: z.uuid() });

function notFound(): never {
  throw new ApiError('NotFound', 'Alert rule not found');
}

export async function listController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(
      buildSuccessResponse(await listAlertRules(req.recountProject!.id))
    );
  } catch (err) {
    next(err);
  }
}

export async function createController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const rule = await createAlertRule(
      req.recountProject!.id,
      req.recountTeam!,
      ruleSchema.parse(req.body)
    );
    res.status(201).json(buildSuccessResponse(rule));
  } catch (err) {
    next(err);
  }
}

export async function updateController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { ruleId } = ruleParams.parse(req.params);
    const rule = await updateAlertRule(
      req.recountProject!.id,
      req.recountTeam!,
      ruleId,
      ruleSchema.parse(req.body)
    );
    res.json(buildSuccessResponse(rule ?? notFound()));
  } catch (err) {
    next(err);
  }
}

export async function deleteController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { ruleId } = ruleParams.parse(req.params);
    if (!(await deleteAlertRule(req.recountProject!.id, ruleId))) {
      notFound();
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}
