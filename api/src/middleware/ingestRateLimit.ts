import rateLimit from '@/middleware/rateLimit';

// Per project, not per IP, since many servers can share a NAT and many
// projects an IP. Counted per task.
// Runs before the body is read, so a refused trace costs no parsing.
export function createIngestRateLimit(now?: () => number) {
  return rateLimit({
    windowMs: 5 * 60_000,
    max: 2000,
    key: (req) => `ingest-project:${req.recountProject!.id}`,
    message: 'Too many traces for this project. Try again in a few minutes.',
    now
  });
}

export default createIngestRateLimit();
