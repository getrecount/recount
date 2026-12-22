import z from 'zod';
import type { NextFunction, Request, Response } from 'express';

import ApiError from '@/ApiError';
import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { boolInt } from '@/utils/zod';
import {
  createLookup,
  deleteLookup,
  listLookups,
  lookupsForTrace,
  requestLookup,
  testLookup,
  updateLookup
} from '@/services/lookups';
import { getTraceForLookup } from '@/services/traces';
import { lookupJwks } from '@/services/lookupTokens';
import {
  portalUserRestrictionsFromRequest,
  sandboxFor
} from '@/controllers/traces';

const fields = {
  kind: z.enum(['fetch', 'link']),
  label: z.string().trim().min(1, 'Enter a label').max(40),
  // Untrimmed, to match keys exactly as ingested.
  metadataKey: z.string().min(1, 'Choose a metadata key').max(64),
  otherKeys: z.array(z.string().min(1, 'Choose a metadata key').max(64)),
  url: z.string().trim().min(1, 'Enter a URL').max(2048),
  portalVisible: z.boolean(),
  // The whole list; an omitted environment has no URL of its own.
  environmentUrls: z.array(
    z.object({
      // Untrimmed, to match environments exactly as ingested.
      environment: z.string().min(1, 'Enter an environment').max(256),
      url: z.string().trim().min(1, 'Enter a URL').max(2048)
    })
  )
};

const createSchema = z.object({
  ...fields,
  otherKeys: fields.otherKeys.default([]),
  portalVisible: fields.portalVisible.default(false),
  environmentUrls: fields.environmentUrls.default([])
});

const updateSchema = z
  .object(fields)
  .partial()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to change');

const lookupParams = z.object({ lookupId: z.uuid() });

function notFound(): never {
  throw new ApiError('NotFound', 'Lookup not found');
}

export async function listController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(buildSuccessResponse(await listLookups(req.recountProject!.id)));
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
    const input = createSchema.parse(req.body);
    const lookup = await createLookup(
      req.recountProject!.id,
      input,
      req.recountUser!.id
    );
    res.status(201).json(buildSuccessResponse(lookup));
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
    const { lookupId } = lookupParams.parse(req.params);
    const changes = updateSchema.parse(req.body);
    const lookup = await updateLookup(
      req.recountProject!.id,
      lookupId,
      changes
    );
    if (!lookup) {
      notFound();
    }
    res.json(buildSuccessResponse(lookup));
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
    const { lookupId } = lookupParams.parse(req.params);
    if (!(await deleteLookup(req.recountProject!.id, lookupId))) {
      notFound();
    }
    res.status(204).end();
  } catch (err) {
    next(err);
  }
}

export async function testController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { lookupId } = lookupParams.parse(req.params);
    // A trace implies its own environment's URL, so not both.
    const { traceId, environment } = z
      .object({
        traceId: z.uuid().optional(),
        environment: z.string().min(1).max(256).optional()
      })
      .refine((b) => !(b.traceId && b.environment), {
        message: 'Give a trace or an environment, not both'
      })
      .parse(req.body ?? {});
    const tested = await testLookup({
      projectId: req.recountProject!.id,
      lookupId,
      traceId,
      environment,
      viewer: { id: req.recountUser!.id, email: req.recountUser!.email }
    });
    if (!tested) {
      notFound();
    }
    res.set('Cache-Control', 'no-store');
    res.json(buildSuccessResponse(tested));
  } catch (err) {
    next(err);
  }
}

// A trace's lookups, for the team or a portal.

const traceQuery = z.object({ sandbox: boolInt.default(false) });

async function loadTrace(req: Request) {
  const { traceId } = z.object({ traceId: z.uuid() }).parse(req.params);
  const { sandbox } = traceQuery.parse(req.query);
  const trace = await getTraceForLookup(
    req.recountProject!.id,
    traceId,
    sandboxFor(req, sandbox),
    portalUserRestrictionsFromRequest(req)
  );
  if (!trace) {
    throw new ApiError('NotFound', 'Trace not found');
  }
  return trace;
}

export async function traceLookupsController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const trace = await loadTrace(req);
    const lookups = await lookupsForTrace(req.recountProject!.id, trace, {
      portal: !!req.recountProjectMember
    });
    res.json(buildSuccessResponse(lookups));
  } catch (err) {
    next(err);
  }
}

// The browser calls the team's endpoint itself: Recount signs the request
// and never sees the response.
export async function traceLookupRequestController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { lookupId } = lookupParams.parse(req.params);
    const trace = await loadTrace(req);
    const request = await requestLookup({
      projectId: req.recountProject!.id,
      lookupId,
      trace,
      viewer: { id: req.recountUser!.id, email: req.recountUser!.email },
      portal: !!req.recountProjectMember
    });
    if (!request) {
      notFound();
    }
    // The token is short-lived and viewer-specific.
    res.set('Cache-Control', 'no-store');
    res.json(buildSuccessResponse(request));
  } catch (err) {
    next(err);
  }
}

// Endpoints may cache these for an hour, so a new key is published that long
// before it signs anything.
export async function jwksController(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.set('Cache-Control', 'public, max-age=3600');
    res.json(await lookupJwks());
  } catch (err) {
    next(err);
  }
}
