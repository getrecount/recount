import { createHash, randomBytes } from 'crypto';
import { and, eq, count, sql } from 'drizzle-orm';
import { apiKeys, projects, teams } from 'db';
import type { InferSelectModel } from 'drizzle-orm';

import db from './database';
import ApiError from '@/ApiError';
import { sameHash } from '@/utils/sameHash';
import { createCache } from './cache';

export type DbInstance = typeof db;

type CachedApiKey = {
  project: InferSelectModel<typeof projects>;
  team: InferSelectModel<typeof teams>;
  sandbox: boolean;
  // Checked on every request: the cache is keyed by the key's id alone.
  keySecretHash: string;
};

type ApiKeyCache = {
  get(id: string): Promise<unknown>;
  set(id: string, value: CachedApiKey): Promise<void>;
  del(id: string): Promise<void>;
};

const PREFIXES = { live: 'live_', sandbox: 'sandbox_' } as const;
const KEY_LIMIT = 5;

function generateKey(sandbox: boolean): {
  raw: string;
  keyId: string;
  secretHash: string;
} {
  const prefix = sandbox ? PREFIXES.sandbox : PREFIXES.live;
  const keyId = randomBytes(8).toString('hex');
  const keySecret = randomBytes(32).toString('hex');
  const raw = `${prefix}${keyId}.${keySecret}`;
  const secretHash = createHash('sha256').update(keySecret).digest('hex');
  return { raw, keyId, secretHash };
}

function parseKey(raw: string): { keyId: string; keySecret: string } | null {
  const prefix = Object.values(PREFIXES).find((p) => raw.startsWith(p));
  if (!prefix) {
    return null;
  }
  const rest = raw.slice(prefix.length);
  const dot = rest.indexOf('.');
  if (dot === -1) {
    return null;
  }
  return { keyId: rest.slice(0, dot), keySecret: rest.slice(dot + 1) };
}

export function createKeyService(dbInstance: DbInstance, cache: ApiKeyCache) {
  async function createApiKey(
    projectId: string,
    name: string,
    sandbox: boolean
  ) {
    const [{ total }] = await dbInstance
      .select({ total: count() })
      .from(apiKeys)
      .where(and(eq(apiKeys.project, projectId), eq(apiKeys.sandbox, sandbox)));

    if (total >= KEY_LIMIT) {
      const type = sandbox ? 'sandbox' : 'live';
      throw new ApiError(
        'Conflict',
        `${type} API key limit of ${KEY_LIMIT} reached`
      );
    }

    const { raw, keyId, secretHash } = generateKey(sandbox);
    const [key] = await dbInstance
      .insert(apiKeys)
      .values({
        project: projectId,
        name,
        keyId,
        keySecret: secretHash,
        sandbox
      })
      .returning();
    return { ...key, raw };
  }

  async function getProjectApiKeys(projectId: string) {
    return dbInstance
      .select({
        id: apiKeys.id,
        project: apiKeys.project,
        name: apiKeys.name,
        sandbox: apiKeys.sandbox,
        dateCreated: apiKeys.dateCreated,
        lastUsed: apiKeys.lastUsed
      })
      .from(apiKeys)
      .where(eq(apiKeys.project, projectId));
  }

  async function revokeApiKey(recordId: string, projectId: string) {
    const [deleted] = await dbInstance
      .delete(apiKeys)
      .where(and(eq(apiKeys.id, recordId), eq(apiKeys.project, projectId)))
      .returning();
    if (deleted) {
      await cache.del(deleted.keyId);
    }
    return deleted ?? null;
  }

  async function getProjectByApiKey(rawKey: string) {
    const parsed = parseKey(rawKey);
    if (!parsed) {
      return null;
    }

    const hash = createHash('sha256').update(parsed.keySecret).digest('hex');

    const cached = (await cache.get(parsed.keyId)) as CachedApiKey | null;
    // Entries cached before the hash was kept are looked up again.
    if (cached?.keySecretHash) {
      const { keySecretHash, ...found } = cached;
      return sameHash(hash, keySecretHash) ? found : null;
    }

    const [row] = await dbInstance
      .select({
        project: projects,
        team: teams,
        keySecretHash: apiKeys.keySecret,
        sandbox: apiKeys.sandbox
      })
      .from(apiKeys)
      .innerJoin(projects, eq(apiKeys.project, projects.id))
      .innerJoin(teams, eq(projects.team, teams.id))
      .where(eq(apiKeys.keyId, parsed.keyId))
      .limit(1);

    if (!row) {
      return null;
    }

    if (!sameHash(hash, row.keySecretHash)) {
      return null;
    }

    const result = {
      project: row.project,
      team: row.team,
      sandbox: row.sandbox
    };
    await cache.set(parsed.keyId, {
      ...result,
      keySecretHash: row.keySecretHash
    });
    dbInstance
      .update(apiKeys)
      .set({ lastUsed: sql`now()` })
      .where(eq(apiKeys.keyId, parsed.keyId))
      .catch(() => {});
    return result;
  }

  return { createApiKey, getProjectApiKeys, revokeApiKey, getProjectByApiKey };
}

// Short, so a revoked key that lingers here (a lookup racing the revoke, or a
// failed delete) soon stops working.
const apiKeyCache = createCache<CachedApiKey>('apikey', 60);

export const {
  createApiKey,
  getProjectApiKeys,
  revokeApiKey,
  getProjectByApiKey
} = createKeyService(db, apiKeyCache);
