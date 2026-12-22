import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

// Owners and admins only. `action` is used in the error message.
export function assertManager(req: Request, action = 'manage portals') {
  const role = req.recountTeamRole;
  if (role !== 'owner' && role !== 'admin') {
    throw new ApiError('Forbidden', `Only owners and admins can ${action}`);
  }
}

// Run ahead of expensive work (e.g. multer buffering an upload) so
// non-managers are rejected first.
export function requireManagerTo(action: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      assertManager(req, action);
      next();
    } catch (err) {
      next(err);
    }
  };
}
