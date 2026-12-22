import { createHash, randomBytes } from 'node:crypto';
import { and, asc, count, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { portalApiKeys, users } from 'db';

import ApiError from '@/ApiError';
import { sameHash } from '@/utils/sameHash';
import logger from './logger';
import db from './database';
import { getPortalWithScope, type PortalWithScope } from './portals';

// Portal API keys: portal_<keyId>.<secret>. The prefix keeps them from being
// mistaken for, or tried as, project ingest keys. Only the secret's SHA-256 is kept.

const PREFIX = 'portal_';
// Enough for a site, a staging copy and a key being rotated in.
export const KEYS_PER_PORTAL = 10;

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

function generateKey() {
  const keyId = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('hex');
  return {
    raw: `${PREFIX}${keyId}.${secret}`,
    keyId,
    secretHash: hashSecret(secret)
  };
}

export function parsePortalApiKey(
  raw: string
): { keyId: string; secret: string } | null {
  if (!raw.startsWith(PREFIX)) {
    return null;
  }
  const rest = raw.slice(PREFIX.length);
  const dot = rest.indexOf('.');
  if (dot <= 0 || dot === rest.length - 1) {
    return null;
  }
  return { keyId: rest.slice(0, dot), secret: rest.slice(dot + 1) };
}

const listColumns = {
  id: portalApiKeys.id,
  name: portalApiKeys.name,
  dateCreated: portalApiKeys.dateCreated,
  lastUsed: portalApiKeys.lastUsed,
  createdByName: sql<
    string | null
  >`nullif(trim(${users.firstName} || ' ' || ${users.lastName}), '')`
};

export async function listPortalApiKeys(portalId: string) {
  return db
    .select(listColumns)
    .from(portalApiKeys)
    .leftJoin(users, eq(users.id, portalApiKeys.createdBy))
    .where(eq(portalApiKeys.portal, portalId))
    .orderBy(asc(portalApiKeys.dateCreated), asc(portalApiKeys.id));
}

// The only time the full value (`raw`) is returned.
export async function createPortalApiKey(input: {
  portalId: string;
  name: string;
  createdBy: string;
}) {
  const { raw, keyId, secretHash } = generateKey();
  const created = await db.transaction(async (tx) => {
    // Serialised per portal so the cap holds.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`portal-api-keys:${input.portalId}`}))`
    );
    const [{ total }] = await tx
      .select({ total: count() })
      .from(portalApiKeys)
      .where(eq(portalApiKeys.portal, input.portalId));
    if (total >= KEYS_PER_PORTAL) {
      throw new ApiError(
        'Conflict',
        `A portal can have at most ${KEYS_PER_PORTAL} API keys. Revoke one first.`
      );
    }
    const [key] = await tx
      .insert(portalApiKeys)
      .values({
        portal: input.portalId,
        name: input.name,
        keyId,
        keySecret: secretHash,
        createdBy: input.createdBy
      })
      .returning({ id: portalApiKeys.id });
    return key;
  });
  const [key] = await db
    .select(listColumns)
    .from(portalApiKeys)
    .leftJoin(users, eq(users.id, portalApiKeys.createdBy))
    .where(eq(portalApiKeys.id, created.id));
  return { ...key, raw };
}

export async function revokePortalApiKey(
  portalId: string,
  keyId: string
): Promise<boolean> {
  const deleted = await db
    .delete(portalApiKeys)
    .where(and(eq(portalApiKeys.id, keyId), eq(portalApiKeys.portal, portalId)))
    .returning({ id: portalApiKeys.id });
  return deleted.length > 0;
}

export type PortalApiKeyAccess = PortalWithScope & {
  key: { id: string; name: string };
};

// Not cached, so a revoked key stops at once.
export async function findPortalByApiKey(
  raw: string
): Promise<PortalApiKeyAccess | null> {
  const parsed = parsePortalApiKey(raw);
  if (!parsed) {
    return null;
  }
  const [key] = await db
    .select({
      id: portalApiKeys.id,
      name: portalApiKeys.name,
      portal: portalApiKeys.portal,
      keySecret: portalApiKeys.keySecret
    })
    .from(portalApiKeys)
    .where(eq(portalApiKeys.keyId, parsed.keyId))
    .limit(1);
  if (!key || !sameHash(key.keySecret, hashSecret(parsed.secret))) {
    return null;
  }
  const portal = await getPortalWithScope(key.portal);
  if (!portal) {
    return null;
  }
  // Not awaited: last-used is a convenience and mustn't slow or fail the request.
  // Written at most once a minute.
  const now = new Date();
  db.update(portalApiKeys)
    .set({ lastUsed: now })
    .where(
      and(
        eq(portalApiKeys.id, key.id),
        or(
          isNull(portalApiKeys.lastUsed),
          lt(portalApiKeys.lastUsed, new Date(now.getTime() - 60_000))
        )
      )
    )
    .catch((err) =>
      logger.warn('Portal API key last-used not recorded', { err })
    );
  return { ...portal, key: { id: key.id, name: key.name } };
}
