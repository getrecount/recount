import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';

type GetSessionUser = typeof import('@/services/session').getSessionUser;

export function createAuthUserMiddleware(getSessionUserFn: GetSessionUser) {
  return async function authUser(
    req: Request,
    _res: Response,
    next: NextFunction
  ) {
    try {
      const user = await getSessionUserFn(req);
      if (!user) {
        return next(new ApiError('Unauthorized', 'Unauthorized'));
      }
      req.recountUser = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

// Lazy-loaded: the session service pulls in sign-in and email, which tests
// behind this middleware don't set up.
export default createAuthUserMiddleware(async (req: Request) => {
  const { getSessionUser } = await import('@/services/session');
  return getSessionUser(req);
});
