import type { NextFunction, Request, Response } from 'express';

import type { Feature } from 'db';

import { requireFeature } from '@/services/entitlements';

type RequireFeature = typeof requireFeature;

export function createCheckFeatureMiddleware(deps: {
  requireFeature: RequireFeature;
}) {
  return function checkFeature(feature: Feature) {
    return async function (req: Request, _res: Response, next: NextFunction) {
      try {
        await deps.requireFeature(req.recountTeam!.id, feature);
        next();
      } catch (err) {
        next(err);
      }
    };
  };
}

export default createCheckFeatureMiddleware({ requireFeature });
