import { beforeEach, describe, expect, vi, test, type Mock } from 'vitest';
import { z } from 'zod';
import type { NextFunction, Request, Response } from 'express';

const mockEnqueueIngestMessage = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('@/services/ingestQueue', () => ({
  enqueueIngestMessage: mockEnqueueIngestMessage
}));

const { default: errorResponse } = await import('./errorResponse');

describe('errorResponse', () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let next: Mock<NextFunction>;

  beforeEach(() => {
    mockEnqueueIngestMessage.mockClear();
    mockEnqueueIngestMessage.mockResolvedValue(undefined);
    req = {};
    res = {
      status: vi.fn(() => res as Response),
      send: vi.fn()
    };
    next = vi.fn();
  });

  test('responds with a bad request error if a ZodError is passed in', () => {
    req.params = { projectId: 'abc123' };
    const validation = z
      .object({
        projectId: z.string().length(36)
      })
      .safeParse(req.params);

    expect(validation.success).toBeFalsy();
    expect(validation.error).toBeTruthy();

    errorResponse(
      validation.error!,
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.send).toHaveBeenCalledWith({
      error: { status: 400, message: 'Bad request' }
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('responds with 413 for a body-parser payload-too-large error', () => {
    const err = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413
    });
    errorResponse(
      err,
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(res.status).toHaveBeenCalledWith(413);
    expect(res.send).toHaveBeenCalledWith({
      error: { status: 413, message: 'Payload too large' }
    });
    expect(next).not.toHaveBeenCalled();
  });

  test('responds with 413 for any error carrying status 413, even without the body-parser type', () => {
    const err = Object.assign(new Error('too big'), { status: 413 });
    errorResponse(
      err,
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(res.status).toHaveBeenCalledWith(413);
  });

  test('records an ingest failure for a 413 on a request with a known project', async () => {
    req.recountProject = { id: 'project-1' } as Request['recountProject'];
    req.recountSandbox = true;
    const err = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413
    });
    errorResponse(
      err,
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    await vi.waitFor(() =>
      expect(mockEnqueueIngestMessage).toHaveBeenCalledTimes(1)
    );
    expect(mockEnqueueIngestMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'failure',
        projectId: 'project-1',
        traceName: null,
        sandbox: true,
        errors: [{ path: '(root)', message: 'Payload too large' }]
      })
    );
  });

  test('does not record an ingest failure for a 413 with no known project', () => {
    const err = Object.assign(new Error('request entity too large'), {
      type: 'entity.too.large',
      status: 413
    });
    errorResponse(
      err,
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(mockEnqueueIngestMessage).not.toHaveBeenCalled();
  });

  test("responds with an internal server error if an error that isn't a ApiError error is passed in", () => {
    errorResponse(
      new Error('An exception'),
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.send).toHaveBeenCalledWith({
      error: { status: 500, message: 'Server error' }
    });
    expect(next).not.toHaveBeenCalled();
  });
});
