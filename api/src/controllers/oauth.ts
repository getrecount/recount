import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import buildSuccessResponse from '@/utils/buildSuccessResponse';
import {
  approveConsentRequest,
  denyConsentRequest,
  getConsentRequest,
  listConnections,
  removeConnection
} from '@/services/oauth';

// The consent page and connected apps, for signed-in users.

// Any string: the service reports non-ids as not found.
const requestParams = z.object({ requestId: z.string() });
const connectionParams = z.object({ connectionId: z.string() });

export async function getConsentRequestController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const request = await getConsentRequest(
      requestParams.parse(req.params).requestId
    );
    res.json(buildSuccessResponse(request));
  } catch (err) {
    next(err);
  }
}

export async function approveConsentRequestController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await approveConsentRequest(
      requestParams.parse(req.params).requestId,
      req.recountUser!.id
    );
    res.json(buildSuccessResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function denyConsentRequestController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const result = await denyConsentRequest(
      requestParams.parse(req.params).requestId
    );
    res.json(buildSuccessResponse(result));
  } catch (err) {
    next(err);
  }
}

export async function listConnectionsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const connections = await listConnections(req.recountUser!.id);
    res.json(buildSuccessResponse(connections));
  } catch (err) {
    next(err);
  }
}

export async function removeConnectionController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    await removeConnection(
      req.recountUser!.id,
      connectionParams.parse(req.params).connectionId
    );
    res.sendStatus(204);
  } catch (err) {
    next(err);
  }
}
