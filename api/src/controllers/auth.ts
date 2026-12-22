import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { deleteSession, requestCode, verifyCode } from '@/services/auth';
import {
  clearSessionCookie,
  getDeviceToken,
  readSessionCookie,
  setDeviceCookie,
  setSessionCookie
} from '@/services/session';

const name = z.string().trim().min(1).max(50);

// Unauthenticated.
export async function requestCodeController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { email, portalSlug } = z
      .object({
        email: z.email().max(254),
        portalSlug: z.string().max(100).optional()
      })
      .parse(req.body);
    const { attemptId } = await requestCode(email, {
      origin: req.get('origin'),
      portalSlug,
      deviceToken: await getDeviceToken(req)
    });
    res.json(buildSuccessResponse({ attemptId }));
  } catch (err) {
    next(err);
  }
}

// Unauthenticated. Creates the account first if a name is given.
export async function verifyCodeController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const input = z
      .object({
        attemptId: z.uuid(),
        code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
        firstName: name.optional(),
        lastName: name.optional()
      })
      .parse(req.body);

    const result = await verifyCode({
      ...input,
      userAgent: req.get('user-agent'),
      ip: req.ip,
      deviceToken: await getDeviceToken(req)
    });
    if (result.status === 'profile_required') {
      res.json(buildSuccessResponse({ status: result.status }));
      return;
    }
    setSessionCookie(req, res, result.token, result.expires);
    setDeviceCookie(req, res, result.device.token, result.device.expires);
    // For the request log.
    req.recountUser = result.user;
    res.json(
      buildSuccessResponse({ status: result.status, user: result.user })
    );
  } catch (err) {
    next(err);
  }
}

export async function signOutController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const token = readSessionCookie(req);
    if (token) {
      await deleteSession(token);
    }
    clearSessionCookie(req, res);
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}
