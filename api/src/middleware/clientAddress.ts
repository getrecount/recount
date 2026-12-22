import type { NextFunction, Request, Response } from 'express';

import { VIA_HEADER } from '@/middleware/originVerify';

// Set by CloudFront (overwriting the client's), since API Gateway only sees
// CloudFront. Trusted only on requests through API Gateway, which originVerify
// has already checked carry CloudFront's secret. Anywhere else (self-hosted,
// local) a client could send them, so req.ip and req.hostname are left to
// Express and 'trust proxy'.
export const CLIENT_IP_HEADER = 'x-recount-client-ip';
export const CLIENT_HOST_HEADER = 'x-recount-client-host';

export default function clientAddress(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  if (req.get(VIA_HEADER) !== 'api-gateway') {
    next();
    return;
  }
  const ip = req.get(CLIENT_IP_HEADER);
  if (ip) {
    Object.defineProperty(req, 'ip', { value: ip, configurable: true });
  }
  const host = req.get(CLIENT_HOST_HEADER);
  if (host) {
    Object.defineProperty(req, 'hostname', {
      value: host,
      configurable: true
    });
  }
  next();
}
