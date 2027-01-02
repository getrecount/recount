import {
  afterEach,
  beforeEach,
  describe,
  expect,
  vi,
  test,
  type Mock
} from 'vitest';
import { z } from 'zod';
import express, {
  type NextFunction,
  type Request,
  type Response
} from 'express';

const mockEnqueueIngestMessage = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('@/services/ingestQueue', () => ({
  enqueueIngestMessage: mockEnqueueIngestMessage
}));

const { default: logger } = await import('@/services/logger');
const { default: errorResponse } = await import('./errorResponse');

describe('errorResponse', () => {
  let req: Partial<Request>;
  let res: Partial<Response>;
  let next: Mock<NextFunction>;

  beforeEach(() => {
    mockEnqueueIngestMessage.mockClear();
    mockEnqueueIngestMessage.mockResolvedValue(undefined);
    req = { originalUrl: '/ingest' };
    res = {
      status: vi.fn(() => res as Response),
      send: vi.fn()
    };
    next = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

  // The body is read before the route is matched, so nothing else has redacted it.
  test('keeps tokens out of the log for a 413', () => {
    const warn = vi.spyOn(logger, 'warn').mockReturnValue(logger);
    req.originalUrl = '/invitations/token/s3cr3t-invite/accept?key=s3cr3t-key';
    errorResponse(
      Object.assign(new Error('too big'), { status: 413 }),
      req as Request,
      res as Response,
      next as unknown as NextFunction
    );
    expect(warn).toHaveBeenCalledWith(
      'Rejected oversized request body',
      expect.objectContaining({ path: '/invitations/token/[redacted]/accept' })
    );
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

  // Through a real app, for the errors Express and body-parser really raise.
  test.each([
    {
      name: 'malformed JSON',
      path: '/items/1?key=s3cr3t',
      headers: { 'content-type': 'application/json' },
      error: { status: 400, message: 'Bad request' },
      reason: 'entity.parse.failed'
    },
    {
      name: 'an unsupported charset',
      path: '/items/1',
      headers: { 'content-type': 'application/json; charset=x-unknown' },
      error: { status: 415, message: 'Unsupported Media Type' },
      reason: 'charset.unsupported'
    },
    {
      name: 'a URL that cannot be decoded',
      path: '/items/%zz',
      headers: { 'content-type': 'text/plain' },
      error: { status: 400, message: 'Bad request' },
      reason: 'URIError'
    }
  ])(
    'refuses $name without logging the body',
    async ({ path, headers, error, reason }) => {
      const warn = vi.spyOn(logger, 'warn').mockReturnValue(logger);
      const logError = vi.spyOn(logger, 'error').mockReturnValue(logger);
      const app = express();
      app.use(express.json());
      app.post('/items/:id', (_req, res) => {
        res.sendStatus(200);
      });
      app.use(errorResponse);
      const server = app.listen(0);
      await new Promise((resolve) => server.once('listening', resolve));
      try {
        const { port } = server.address() as { port: number };
        const response = await fetch(`http://localhost:${port}${path}`, {
          method: 'POST',
          headers,
          body: '{"password": s3cr3t}'
        });
        expect(response.status).toBe(error.status);
        expect(await response.json()).toEqual({ error });
      } finally {
        server.close();
      }
      expect(warn.mock.calls).toEqual([
        [
          'Rejected unreadable request',
          { path: path.split('?')[0], status: error.status, reason }
        ]
      ]);
      expect(logError).not.toHaveBeenCalled();
    }
  );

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
