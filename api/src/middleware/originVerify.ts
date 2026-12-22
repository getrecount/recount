import { timingSafeEqual } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';

// For running on AWS behind CloudFront and API Gateway. API Gateway is
// publicly reachable, bypassing any firewall on CloudFront, so
// CloudFront adds a secret header and API Gateway requests without it are
// refused. API Gateway sets VIA_HEADER (overwriting the client's); requests
// without it are health checks or local development.
export const VIA_HEADER = 'x-recount-via';
export const ORIGIN_VERIFY_HEADER = 'x-origin-verify';

export default function originVerify(secret: string | undefined) {
  const expected = secret ? Buffer.from(secret) : undefined;

  return function (req: Request, res: Response, next: NextFunction) {
    if (req.get(VIA_HEADER) !== 'api-gateway') {
      next();
      return;
    }
    const given = Buffer.from(req.get(ORIGIN_VERIFY_HEADER) ?? '');
    if (
      !expected ||
      given.length !== expected.length ||
      !timingSafeEqual(given, expected)
    ) {
      res.sendStatus(403);
      return;
    }
    next();
  };
}
