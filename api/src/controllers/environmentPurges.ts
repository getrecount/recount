import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  environmentPurgesService,
  kickEnvironmentPurges
} from '@/services/environmentPurges';

// Untrimmed, to match environments exactly as ingested.
const environmentSchema = z.object({
  environment: z.string().min(1).max(256)
});

export async function overviewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const overview = await environmentPurgesService.overview(
      req.recountProject!.id
    );
    res.json(buildSuccessResponse(overview));
  } catch (err) {
    next(err);
  }
}

export async function previewController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { environment } = environmentSchema.parse(req.query);
    const preview = await environmentPurgesService.preview(
      req.recountProject!.id,
      environment
    );
    res.json(buildSuccessResponse(preview));
  } catch (err) {
    next(err);
  }
}

export async function requestController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { environment } = environmentSchema.parse(req.body);
    const requested = await environmentPurgesService.requestPurge({
      project: {
        id: req.recountProject!.id,
        name: req.recountProject!.name,
        teamName: req.recountTeam!.name
      },
      environment,
      requester: { id: req.recountUser!.id, email: req.recountUser!.email }
    });
    res.status(201).json(buildSuccessResponse(requested));
  } catch (err) {
    next(err);
  }
}

export async function confirmController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { purgeId } = z.object({ purgeId: z.uuid() }).parse(req.params);
    const { code } = z
      .object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') })
      .parse(req.body);
    const purge = await environmentPurgesService.confirmPurge({
      projectId: req.recountProject!.id,
      purgeId,
      requesterId: req.recountUser!.id,
      code
    });
    kickEnvironmentPurges();
    res.json(buildSuccessResponse(purge));
  } catch (err) {
    next(err);
  }
}
