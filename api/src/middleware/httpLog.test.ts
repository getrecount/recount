import { describe, test, expect, vi, beforeEach } from 'vitest';
import express, {
  Router,
  type NextFunction,
  type Request,
  type Response
} from 'express';

const mockLoggerLog = vi.hoisted(() => vi.fn());

vi.mock('../services/logger', () => ({
  default: { log: mockLoggerLog }
}));

const { default: httpLog } = await import('./httpLog');

function fakeRequest(overrides: Partial<Request> = {}): Request {
  return {
    ip: '10.0.0.1',
    method: 'POST',
    originalUrl: '/ingest',
    path: '/ingest',
    baseUrl: '',
    params: {},
    get: vi.fn((header: string) =>
      header === 'user-agent' ? 'recount-sdk/1.0' : undefined
    ),
    ...overrides
  } as unknown as Request;
}

function fakeResponse(statusCode: number) {
  const listeners = new Map<string, () => void>();
  const res = {
    on: vi.fn((event: string, listener: () => void) => {
      listeners.set(event, listener);
      return res;
    }),
    statusCode,
    locals: {}
  } as unknown as Response;
  return { res, finish: () => listeners.get('finish')?.() };
}

// A real app, so req.route is set as Express really sets it, including on errors.
async function requestThroughApp(paths: string[]) {
  const projectRouter = Router({ mergeParams: true });
  projectRouter.get('/traces/:traceId', (_req, res) => {
    res.sendStatus(200);
  });
  projectRouter.get('/broken/:id', () => {
    throw new Error('broken');
  });
  const invitationsRouter = Router();
  invitationsRouter.get('/token/:token', (_req, res) => {
    res.sendStatus(200);
  });
  const app = express();
  app.use(httpLog);
  app.use('/invitations', invitationsRouter);
  app.use('/teams/:teamSlug/projects/:projectSlug', projectRouter);
  app.use((_err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.sendStatus(500);
  });
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address() as { port: number };
    for (const path of paths) {
      await fetch(`http://localhost:${port}${path}`);
    }
  } finally {
    server.close();
  }
  return mockLoggerLog.mock.calls.map(
    ([, , fields]) => fields as Record<string, unknown>
  );
}

describe('httpLog', () => {
  beforeEach(() => {
    mockLoggerLog.mockClear();
  });

  test('calls next immediately', () => {
    const next = vi.fn();
    httpLog(fakeRequest(), fakeResponse(200).res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0]).toBeUndefined();
  });

  test('logs the request as fields when it finishes', () => {
    const { res, finish } = fakeResponse(201);
    httpLog(
      fakeRequest({
        originalUrl: '/ingest?key=secret',
        recountProject: { id: 'proj_1' } as Request['recountProject']
      }),
      res,
      vi.fn()
    );
    expect(mockLoggerLog).not.toHaveBeenCalled();

    finish();

    expect(mockLoggerLog).toHaveBeenCalledTimes(1);
    const [level, message, fields] = mockLoggerLog.mock.calls[0];
    expect(level).toBe('info');
    expect(message).toBe('request');
    expect(fields).toMatchObject({
      method: 'POST',
      path: '/ingest',
      status: 201,
      projectId: 'proj_1',
      ip: '10.0.0.1',
      userAgent: 'recount-sdk/1.0'
    });
    expect(fields.durationMs).toEqual(expect.any(Number));
    expect(fields.requestId).toEqual(expect.any(String));
    expect(res.locals.requestId).toBe(fields.requestId);
  });

  test("uses API Gateway's trace ID as the request ID", () => {
    const traceId = 'Root=1-67891233-abcdef012345678912345678';
    const { res, finish } = fakeResponse(200);
    httpLog(
      fakeRequest({
        get: vi.fn((header: string) =>
          header === 'x-amzn-trace-id' ? traceId : undefined
        ) as unknown as Request['get']
      }),
      res,
      vi.fn()
    );
    finish();
    expect(mockLoggerLog.mock.calls[0][2].requestId).toBe(traceId);
  });

  test('logs health checks at debug', () => {
    const { res, finish } = fakeResponse(200);
    httpLog(
      fakeRequest({ method: 'GET', originalUrl: '/health', path: '/health' }),
      res,
      vi.fn()
    );
    finish();
    expect(mockLoggerLog.mock.calls[0][0]).toBe('debug');
  });

  test('logs the route pattern rather than the URL', async () => {
    const [ok, failed, unmatched] = await requestThroughApp([
      '/teams/acme/projects/web/traces/abc123',
      '/teams/acme/projects/web/broken/1',
      '/nowhere'
    ]);
    expect(ok).toMatchObject({
      path: '/teams/acme/projects/web/traces/abc123',
      route: '/teams/:teamSlug/projects/:projectSlug/traces/:traceId',
      status: 200
    });
    expect(failed).toMatchObject({
      route: '/teams/:teamSlug/projects/:projectSlug/broken/:id',
      status: 500
    });
    expect(unmatched).toMatchObject({ route: undefined, status: 404 });
  });

  test('names each param when two have the same value', async () => {
    const [log] = await requestThroughApp([
      '/teams/acme/projects/acme/traces/abc123'
    ]);
    expect(log.route).toBe(
      '/teams/:teamSlug/projects/:projectSlug/traces/:traceId'
    );
  });

  test('keeps invitation tokens out of the path', async () => {
    const [log] = await requestThroughApp([
      '/invitations/token/s3cr3t-invite?ref=email'
    ]);
    expect(log).toMatchObject({
      path: '/invitations/token/[redacted]',
      route: '/invitations/token/:token'
    });
  });

  test('keeps them out when escaped, and when the URL is malformed', async () => {
    const logs = await requestThroughApp([
      '/invitations/token/%733cr3t-invite',
      '/invitations/token/s3cr3t-invite%zz'
    ]);
    expect(logs.map((log) => log.path)).toEqual([
      '/invitations/token/[redacted]',
      '/invitations/token/[redacted]'
    ]);
  });
});
