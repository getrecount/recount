import * as Sentry from '@sentry/node';
import express, { type Request, type Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { ZodError } from 'zod';

import ApiError from '@/ApiError';
import logger from '@/services/logger';
import httpLog from '@/middleware/httpLog';
import authApiKey from '@/middleware/authApiKey';
import errorResponse from '@/middleware/errorResponse';
import ingestBody from '@/middleware/ingestBody';
import ingestRateLimit from '@/middleware/ingestRateLimit';
import clientAddress from '@/middleware/clientAddress';
import originVerify from '@/middleware/originVerify';
import rateLimit from '@/middleware/rateLimit';
import teamsRouter from '@/routes/teams';
import portalApiRouter from '@/routes/portalApi';
import portalRouter from '@/routes/portal';
import portalHostsRouter from '@/routes/portalHosts';
import projectInvitationsRouter from '@/routes/projectInvitations';
import reportVerifyRouter from '@/routes/reportVerify';
import ingestRouter, { INGEST_PATHS, isIngestPath } from '@/routes/ingest';
import mcpRouter from '@/routes/mcp';
import invitationsRouter from '@/routes/invitations';
import usersRouter from '@/routes/users';
import authRouter from '@/routes/auth';
import oauthRouter from '@/routes/oauth';
import { disconnect as disconnectCache } from '@/services/cache';
import { startReportEmails } from '@/services/reportDeliveries';
import { startAuthSweep } from '@/services/auth';
import { startEnvironmentPurges } from '@/services/environmentPurges';
import { startOAuthSweep } from '@/services/oauth';
import { mcpOAuthRouter } from '@/middleware/mcpAuth';
import { jwksController } from '@/controllers/lookups';
import { isAllowedOrigin } from '@/services/allowedOrigins';
import {
  loadPlugins,
  mountRawRoutes,
  mountRoutes,
  pluginSpecifiers,
  startPluginJobs
} from '@/plugins';
import { createPluginContext } from '@/plugins/context';
import { getIngestQueue } from '@/services/ingestQueue';
import { getMailer } from '@/services/mailTransport';
import { getReportWorkerTrigger } from '@/services/reportWorker';
import { missingSettings } from '@/utils/requiredSettings';

const missing = missingSettings();
if (missing.length) {
  throw new Error(`Set ${missing.join(' and ')}: required in production`);
}

await loadPlugins(
  pluginSpecifiers(process.env.RECOUNT_PLUGINS),
  createPluginContext()
);

// Set up now so a misconfiguration fails startup, not the first request.
await Promise.all([getIngestQueue(), getReportWorkerTrigger()]);
getMailer();

const PORT = 8080;
const app = express();
// One proxy in front: API Gateway on AWS, or a self-hosted reverse proxy. On
// AWS the real client IP and host come from CloudFront's headers instead
// (clientAddress).
app.set('trust proxy', 1);

// The report worker only queues emails: it may have no internet access.
const stopReportEmails = startReportEmails();
const stopAuthSweep = startAuthSweep();
const stopOAuthSweep = startOAuthSweep();
const stopEnvironmentPurges = startEnvironmentPurges();
const stopPluginJobs = startPluginJobs();

// A load balancer can keep routing here for a few seconds after we're told to
// stop, so keep accepting requests for DRAIN_MS, then let in-flight ones
// (records queries can take 20s) finish within FINISH_MS. Give the container at
// least the two together to stop in.
const DRAIN_MS = 10_000;
const FINISH_MS = 40_000;

let stopping = false;
async function stop(signal: NodeJS.Signals) {
  if (stopping) {
    return;
  }
  stopping = true;
  logger.info('Shutting down', { signal });
  stopReportEmails();
  stopAuthSweep();
  stopOAuthSweep();
  stopEnvironmentPurges();
  stopPluginJobs();
  if (signal === 'SIGTERM' && process.env.NODE_ENV === 'production') {
    await new Promise((resolve) => setTimeout(resolve, DRAIN_MS));
  }
  await new Promise<void>((resolve) => {
    const giveUp = setTimeout(resolve, FINISH_MS);
    server.close(() => {
      clearTimeout(giveUp);
      resolve();
    });
  });
  await Promise.all([disconnectCache(), Sentry.flush(2000)]);
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

app.use(originVerify(process.env.ORIGIN_VERIFY_SECRET));
app.use(clientAddress);
app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        return callback(null, false);
      }
      isAllowedOrigin(origin).then(
        (allowed) => callback(null, allowed),
        // Deny rather than error: an error fails even requests that don't need CORS.
        (err) => {
          logger.error('Checking CORS origin failed', { origin, err });
          callback(null, false);
        }
      );
    },
    credentials: true
  })
);

// Per-IP cap, counted per task. Ingest is limited per project instead, since
// many projects can share an IP.
app.use(
  rateLimit({
    windowMs: 5 * 60_000,
    max: 2000,
    skip: (req) => isIngestPath(req.path)
  })
);

mountRawRoutes(app);

// authApiKey runs before the body parser so a 413 can be attributed to a
// project and the rate limit can refuse a trace before its body is read.
app.use(
  INGEST_PATHS,
  httpLog,
  authApiKey,
  ingestRateLimit,
  ingestBody,
  ingestRouter
);

app.use(express.json({ limit: '100kb' }));
app.use(httpLog);

app.get('/', (_req: Request, res: Response) => {
  res.sendStatus(200);
});

// Deliberately skips the database: under load a query here can queue on the
// pool, time out and get a healthy task replaced.
app.get('/health', (_req: Request, res: Response) => {
  res.sendStatus(200);
});

// OAuth server for MCP clients.
app.use(mcpOAuthRouter);
// Keys that sign lookup tokens.
app.get('/.well-known/jwks.json', jwksController);

// Plugin routes go before the core's, so a plugin route under /teams applies
// its own rate limit first and the user is looked up once.
mountRoutes(app);

app.use('/reports/verify', reportVerifyRouter);
app.use('/auth', authRouter);
app.use('/oauth', oauthRouter);
app.use('/teams', teamsRouter);
app.use('/portal/:teamSlug/:portalSlug', portalRouter);
// Portal API, authenticated with a portal API key.
app.use('/v1/portal', portalApiRouter);
app.use('/portal-hosts', portalHostsRouter);
app.use('/invitations', invitationsRouter);
app.use('/project-invitations', projectInvitationsRouter);

app.use('/users', usersRouter);

app.use('/mcp', mcpRouter);

app.use(/(.*)/, (_req, _res, next) => {
  next(new ApiError('NotFound', 'Not found'));
});

Sentry.setupExpressErrorHandler(app, {
  shouldHandleError(error) {
    return !(error instanceof ApiError) && !(error instanceof ZodError);
  }
});
app.use(errorResponse);

const server = app.listen(PORT, () =>
  logger.info(`API started on port ${PORT}`)
);
