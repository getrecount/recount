import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { entityName, timezone } from '@/utils/zod';
import {
  createProject,
  countProjectsForTeam,
  getProjectsForTeam,
  getProjectActivityForTeam,
  updateProject,
  deleteProject
} from '@/services/projects';
import { getEntitlements } from '@/services/entitlements';
import { limitReachedMessage } from '@/plugins';
import { isUniqueViolation } from '@/services/database';

export async function createController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const role = req.recountTeamRole;
    if (role !== 'owner' && role !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only team owners and admins can create projects'
      );
    }

    const teamId = req.recountTeam!.id;

    const { maxProjects } = await getEntitlements(teamId);
    if (maxProjects !== null) {
      const current = await countProjectsForTeam(teamId);
      if (current >= maxProjects) {
        throw new ApiError(
          'Forbidden',
          limitReachedMessage('projects', maxProjects)
        );
      }
    }

    const { name, timezone: tz } = z
      .object({ name: entityName, timezone: timezone.optional() })
      .parse(req.body);
    const project = await createProject(name, teamId, tz);
    res.status(201).json(buildSuccessResponse(project));
  } catch (err) {
    if (isUniqueViolation(err)) {
      next(new ApiError('Conflict', 'A project with that name already exists'));
    } else {
      next(err);
    }
  }
}

export async function listController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const projects = await getProjectsForTeam(req.recountTeam!.id);
    res.json(buildSuccessResponse(projects));
  } catch (err) {
    next(err);
  }
}

export async function activityController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const activity = await getProjectActivityForTeam(req.recountTeam!.id);
    res.json(buildSuccessResponse(activity));
  } catch (err) {
    next(err);
  }
}

export async function getController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(buildSuccessResponse(req.recountProject!));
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
    const role = req.recountTeamRole;
    if (role !== 'owner' && role !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only team owners and admins can update project settings'
      );
    }

    const { name, timezone: tz } = z
      .object({ name: entityName, timezone: timezone.optional() })
      .parse(req.body);
    const project = await updateProject(req.recountProject!.id, name, tz);
    res.json(buildSuccessResponse(project));
  } catch (err) {
    if (isUniqueViolation(err)) {
      next(new ApiError('Conflict', 'A project with that name already exists'));
    } else {
      next(err);
    }
  }
}

export async function deleteController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const role = req.recountTeamRole;
    if (role !== 'owner' && role !== 'admin') {
      throw new ApiError(
        'Forbidden',
        'Only team owners and admins can delete projects'
      );
    }

    const projectId = req.recountProject!.id;

    await deleteProject(projectId);

    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}
