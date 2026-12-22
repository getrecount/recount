import { and, asc, count, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { projectLookupUrls, projectLookups } from 'db';

import ApiError from '@/ApiError';
import db, { isUniqueViolation } from './database';
import logger from './logger';
import { lookupAudience, lookupToken } from './lookupTokens';
import { getTraceForLookup, latestTraceWithMetadataKeys } from './traces';

// Lookups: buttons on a trace's metadata values that fetch the full record
// from the team's own system. Each may have per-environment URLs
// (projectLookupUrls); a trace uses its environment's, else the default.

export const LOOKUPS_PER_PROJECT = 10;
export const ENVIRONMENT_URLS_PER_LOOKUP = 10;
export const OTHER_KEYS_PER_LOOKUP = 9;
// Other keys can be used by name too: {Customer code}.
export const VALUE_PLACEHOLDER = '{value}';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type LookupKind = 'fetch' | 'link';

export type EnvironmentUrlInput = { environment: string; url: string };

export type LookupInput = {
  kind: LookupKind;
  label: string;
  metadataKey: string;
  otherKeys: string[];
  url: string;
  portalVisible: boolean;
  environmentUrls: EnvironmentUrlInput[];
};

const columns = {
  id: projectLookups.id,
  kind: projectLookups.kind,
  label: projectLookups.label,
  metadataKey: projectLookups.metadataKey,
  otherKeys: projectLookups.otherKeys,
  url: projectLookups.url,
  portalVisible: projectLookups.portalVisible,
  dateCreated: projectLookups.dateCreated,
  dateUpdated: projectLookups.dateUpdated
};

const urlColumns = {
  id: projectLookupUrls.id,
  lookup: projectLookupUrls.lookup,
  environment: projectLookupUrls.environment,
  url: projectLookupUrls.url
};

type LookupRow = {
  id: string;
  kind: LookupKind;
  label: string;
  metadataKey: string;
  otherKeys: string[];
  url: string;
  portalVisible: boolean;
  dateCreated: Date;
  dateUpdated: Date;
};

type EnvironmentUrlRow = {
  id: string;
  lookup: string;
  environment: string;
  url: string;
};

// What a fetch lookup's tokens are for, which its endpoint checks; null for a link.
type Audience = string | null;

export type EnvironmentUrl = {
  id: string;
  environment: string;
  url: string;
  audience: Audience;
};

export type Lookup = LookupRow & {
  audience: Audience;
  environmentUrls: EnvironmentUrl[];
};

function assemble(row: LookupRow, urls: EnvironmentUrlRow[]): Lookup {
  const audience = (id: string) =>
    row.kind === 'fetch' ? lookupAudience(id) : null;
  return {
    ...row,
    audience: audience(row.id),
    environmentUrls: urls
      .filter((u) => u.lookup === row.id)
      .map((u) => ({
        id: u.id,
        environment: u.environment,
        url: u.url,
        audience: audience(u.id)
      }))
  };
}

// The target's id is what a fetch token is for (lookupAudience).
function lookupTarget(
  lookup: Lookup,
  environment: string | null
): { id: string; url: string } {
  return (
    lookup.environmentUrls.find((u) => u.environment === environment) ?? lookup
  );
}

// The lookup's own key first.
type LookupValues = {
  key: string;
  value: string;
  values: Record<string, string>;
};

// {value} is the button's key's value, even if another key is named `value`.
// Braces around anything else are left alone.
export function lookupUrl(
  template: string,
  { value, values }: Pick<LookupValues, 'value' | 'values'>
): string {
  return template.replace(/\{([^{}]+)\}/g, (placeholder, name: string) => {
    const filled =
      placeholder === VALUE_PLACEHOLDER
        ? value
        : Object.hasOwn(values, name)
          ? values[name]
          : null;
    return filled === null ? placeholder : encodeURIComponent(filled);
  });
}

function sameFor(keys: string[], value: string): LookupValues {
  return {
    key: keys[0],
    value,
    values: Object.fromEntries(keys.map((k) => [k, value]))
  };
}

// Browsers allow requests from https pages to localhost and treat it as secure.
function isLoopback(url: URL): boolean {
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    /^127\.\d+\.\d+\.\d+$/.test(host)
  );
}

const badRequest = (message: string) => new ApiError('BadRequest', message);

// Null if the URL is fine.
function urlProblem(
  kind: LookupKind,
  url: string,
  keys: string[]
): string | null {
  let one: URL;
  let other: URL;
  try {
    one = new URL(lookupUrl(url, sameFor(keys, 'a')));
    other = new URL(lookupUrl(url, sameFor(keys, 'b')));
  } catch {
    return 'Enter a full URL, starting with https://';
  }
  // A trace's values never decide where the request goes.
  if (one.origin !== other.origin) {
    return "Put the values in the URL's path or query, not its domain";
  }
  // Both run in the viewer's browser, so internal addresses (VPN) are fine,
  // but only over the web.
  if (kind === 'fetch') {
    // Browsers block https-to-http requests except to localhost.
    if (
      one.protocol !== 'https:' &&
      !(one.protocol === 'http:' && isLoopback(one))
    ) {
      return 'Use an https:// URL';
    }
    if (one.username || one.password) {
      return 'Leave the username and password out of the URL. Recount sends a token with each request instead.';
    }
    return null;
  }
  if (one.protocol !== 'https:' && one.protocol !== 'http:') {
    return 'Enter a full URL, starting with https://';
  }
  // A link has only its URL to carry the values, so it needs a placeholder.
  if (one.href === other.href) {
    return `Put ${VALUE_PLACEHOLDER} in the URL where the value goes`;
  }
  return null;
}

function checkKeys(input: Pick<LookupInput, 'metadataKey' | 'otherKeys'>) {
  if (input.otherKeys.length > OTHER_KEYS_PER_LOOKUP) {
    throw badRequest(
      `A lookup can send at most ${OTHER_KEYS_PER_LOOKUP} other keys`
    );
  }
  const seen = new Set([input.metadataKey]);
  for (const key of input.otherKeys) {
    if (seen.has(key)) {
      throw badRequest(`${key} is sent more than once`);
    }
    seen.add(key);
  }
}

function checkUrls(
  input: Pick<
    LookupInput,
    'kind' | 'url' | 'environmentUrls' | 'metadataKey' | 'otherKeys'
  >
) {
  const keys = [input.metadataKey, ...input.otherKeys];
  const problem = urlProblem(input.kind, input.url, keys);
  if (problem) {
    throw badRequest(problem);
  }
  if (input.environmentUrls.length > ENVIRONMENT_URLS_PER_LOOKUP) {
    throw badRequest(
      `A lookup can have at most ${ENVIRONMENT_URLS_PER_LOOKUP} environment URLs`
    );
  }
  const seen = new Set<string>();
  for (const { environment, url } of input.environmentUrls) {
    if (seen.has(environment)) {
      throw badRequest(`There's more than one URL for ${environment}`);
    }
    seen.add(environment);
    const reason = urlProblem(input.kind, url, keys);
    if (reason) {
      throw badRequest(`${environment}: ${reason}`);
    }
  }
}

function duplicateKey(metadataKey: string) {
  return new ApiError(
    'Conflict',
    `There's already a lookup for ${metadataKey}`
  );
}

async function environmentUrlsOf(
  lookupIds: string[],
  tx: Tx | typeof db = db
): Promise<EnvironmentUrlRow[]> {
  if (lookupIds.length === 0) {
    return [];
  }
  return tx
    .select(urlColumns)
    .from(projectLookupUrls)
    .where(inArray(projectLookupUrls.lookup, lookupIds))
    .orderBy(asc(projectLookupUrls.environment));
}

export async function listLookups(projectId: string): Promise<Lookup[]> {
  const rows = await db
    .select(columns)
    .from(projectLookups)
    .where(eq(projectLookups.project, projectId))
    .orderBy(asc(projectLookups.dateCreated), asc(projectLookups.id));
  const urls = await environmentUrlsOf(rows.map((r) => r.id));
  return rows.map((row) => assemble(row, urls));
}

async function findLookup(
  projectId: string,
  lookupId: string,
  { tx = db, lock = false }: { tx?: Tx | typeof db; lock?: boolean } = {}
): Promise<Lookup | null> {
  const query = tx
    .select(columns)
    .from(projectLookups)
    .where(
      and(
        eq(projectLookups.id, lookupId),
        eq(projectLookups.project, projectId)
      )
    );
  const [row] = await (lock ? query.for('update') : query);
  return row ? assemble(row, await environmentUrlsOf([row.id], tx)) : null;
}

// Updates existing environments' URLs in place rather than replacing them, so
// their audience (which the endpoint is configured with) stays stable.
async function saveEnvironmentUrls(
  tx: Tx,
  lookupId: string,
  urls: EnvironmentUrlInput[]
) {
  const environments = urls.map((u) => u.environment);
  await tx
    .delete(projectLookupUrls)
    .where(
      and(
        eq(projectLookupUrls.lookup, lookupId),
        environments.length > 0
          ? notInArray(projectLookupUrls.environment, environments)
          : undefined
      )
    );
  for (const { environment, url } of urls) {
    await tx
      .insert(projectLookupUrls)
      .values({ lookup: lookupId, environment, url })
      .onConflictDoUpdate({
        target: [projectLookupUrls.lookup, projectLookupUrls.environment],
        set: { url, dateUpdated: new Date() },
        setWhere: sql`${projectLookupUrls.url} IS DISTINCT FROM excluded.url`
      });
  }
}

export async function createLookup(
  projectId: string,
  input: LookupInput,
  createdBy: string
): Promise<Lookup> {
  checkKeys(input);
  checkUrls(input);
  const { environmentUrls, ...fields } = input;
  try {
    return await db.transaction(async (tx) => {
      // Serialised per project so the cap holds.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`project-lookups:${projectId}`}))`
      );
      const [{ total }] = await tx
        .select({ total: count() })
        .from(projectLookups)
        .where(eq(projectLookups.project, projectId));
      if (total >= LOOKUPS_PER_PROJECT) {
        throw new ApiError(
          'Conflict',
          `A project can have at most ${LOOKUPS_PER_PROJECT} lookups`
        );
      }
      const [created] = await tx
        .insert(projectLookups)
        .values({ project: projectId, ...fields, createdBy })
        .returning({ id: projectLookups.id });
      await saveEnvironmentUrls(tx, created.id, environmentUrls);
      return (await findLookup(projectId, created.id, { tx }))!;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw duplicateKey(input.metadataKey);
    }
    throw err;
  }
}

// `environmentUrls`, if given, is the whole list.
export async function updateLookup(
  projectId: string,
  lookupId: string,
  changes: Partial<LookupInput>
): Promise<Lookup | null> {
  const { environmentUrls, ...fields } = changes;
  try {
    return await db.transaction(async (tx) => {
      // Locked, so concurrent saves can't mix environment URLs.
      const existing = await findLookup(projectId, lookupId, {
        tx,
        lock: true
      });
      if (!existing) {
        return null;
      }
      // Only changes to the URL, kind or keys are validated, so relabelling
      // never fails on a rule that's since changed.
      const keys = {
        metadataKey: fields.metadataKey ?? existing.metadataKey,
        otherKeys: fields.otherKeys ?? existing.otherKeys
      };
      if (fields.metadataKey !== undefined || fields.otherKeys !== undefined) {
        checkKeys(keys);
      }
      if (
        fields.kind !== undefined ||
        fields.url !== undefined ||
        environmentUrls !== undefined ||
        fields.metadataKey !== undefined ||
        fields.otherKeys !== undefined
      ) {
        checkUrls({
          kind: fields.kind ?? existing.kind,
          url: fields.url ?? existing.url,
          environmentUrls: environmentUrls ?? existing.environmentUrls,
          ...keys
        });
      }
      await tx
        .update(projectLookups)
        .set({ ...fields, dateUpdated: new Date() })
        .where(eq(projectLookups.id, lookupId));
      if (environmentUrls) {
        await saveEnvironmentUrls(tx, lookupId, environmentUrls);
      }
      return findLookup(projectId, lookupId, { tx });
    });
  } catch (err) {
    if (fields.metadataKey !== undefined && isUniqueViolation(err)) {
      throw duplicateKey(fields.metadataKey);
    }
    throw err;
  }
}

export async function deleteLookup(
  projectId: string,
  lookupId: string
): Promise<boolean> {
  const deleted = await db
    .delete(projectLookups)
    .where(
      and(
        eq(projectLookups.id, lookupId),
        eq(projectLookups.project, projectId)
      )
    )
    .returning({ id: projectLookups.id });
  return deleted.length > 0;
}

export function metadataValue(metadata: unknown, key: string): string | null {
  if (!metadata || typeof metadata !== 'object') {
    return null;
  }
  const value = (metadata as Record<string, unknown>)[key];
  if (typeof value === 'string') {
    return value.trim() ? value : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return null;
}

// Null unless the trace has a value for each of the lookup's keys.
function lookupValues(
  metadata: unknown,
  lookup: Pick<Lookup, 'metadataKey' | 'otherKeys'>
): LookupValues | null {
  const entries: [string, string][] = [];
  for (const key of [lookup.metadataKey, ...lookup.otherKeys]) {
    const value = metadataValue(metadata, key);
    if (value === null) {
      return null;
    }
    entries.push([key, value]);
  }
  return {
    key: lookup.metadataKey,
    value: entries[0][1],
    // Own properties, so a key like __proto__ is only a key.
    values: Object.fromEntries(entries)
  };
}

export type LookupTrace = {
  id: string;
  name: string;
  environment: string | null;
  metadata: unknown;
  dateCreated: Date;
};

export type TraceLookup = {
  id: string;
  kind: LookupKind;
  label: string;
  metadataKey: string;
  href: string | null;
};

// Portal members see only lookups shared with portals.
export async function lookupsForTrace(
  projectId: string,
  trace: Pick<LookupTrace, 'environment' | 'metadata'>,
  { portal }: { portal: boolean }
): Promise<TraceLookup[]> {
  const lookups = await listLookups(projectId);
  return lookups.flatMap((lookup) => {
    if (portal && !lookup.portalVisible) {
      return [];
    }
    const values = lookupValues(trace.metadata, lookup);
    if (values === null) {
      return [];
    }
    const { url } = lookupTarget(lookup, trace.environment);
    return [
      {
        id: lookup.id,
        kind: lookup.kind,
        label: lookup.label,
        metadataKey: lookup.metadataKey,
        href: lookup.kind === 'link' ? lookupUrl(url, values) : null
      }
    ];
  });
}

export type LookupRequest = { url: string; token: string };

// Recount only signs the request: the browser calls the team's endpoint
// itself, so the record never passes through Recount. Null when the viewer
// has no such lookup on this trace.
export async function requestLookup(input: {
  projectId: string;
  lookupId: string;
  trace: LookupTrace;
  viewer: { id: string; email: string };
  portal: boolean;
}): Promise<LookupRequest | null> {
  const lookup = await findLookup(input.projectId, input.lookupId);
  if (!lookup || lookup.kind !== 'fetch') {
    return null;
  }
  if (input.portal && !lookup.portalVisible) {
    return null;
  }
  const values = lookupValues(input.trace.metadata, lookup);
  if (values === null) {
    return null;
  }

  const target = lookupTarget(lookup, input.trace.environment);
  const token = await lookupToken(lookupAudience(target.id), {
    ...values,
    trace: {
      id: input.trace.id,
      name: input.trace.name,
      environment: input.trace.environment,
      dateCreated: input.trace.dateCreated.toISOString()
    },
    viewer: { email: input.viewer.email, portal: input.portal }
  });

  // Recount never sees the response.
  logger.info('Lookup signed', {
    project: input.projectId,
    lookup: lookup.id,
    trace: input.trace.id,
    user: input.viewer.id,
    portal: input.portal
  });
  return { url: lookupUrl(target.url, values), token };
}

// Tries a fetch lookup against `traceId`, or else the project's latest trace
// with values for all its keys and a matching environment. `trace` is null
// when there's none to try. Null when there's no such lookup.
export async function testLookup(input: {
  projectId: string;
  lookupId: string;
  traceId?: string;
  environment?: string;
  viewer: { id: string; email: string };
}): Promise<{
  trace: { id: string; name: string; dateCreated: Date } | null;
  request: LookupRequest | null;
} | null> {
  const lookup = await findLookup(input.projectId, input.lookupId);
  if (!lookup) {
    return null;
  }
  if (lookup.kind !== 'fetch') {
    throw badRequest('Only lookups that fetch can be tested');
  }
  if (
    input.environment !== undefined &&
    !lookup.environmentUrls.some((u) => u.environment === input.environment)
  ) {
    throw badRequest(`The lookup has no URL for ${input.environment}`);
  }
  const trace = input.traceId
    ? await getTraceForLookup(input.projectId, input.traceId)
    : await latestTraceWithMetadataKeys(
        input.projectId,
        [lookup.metadataKey, ...lookup.otherKeys],
        input.environment !== undefined
          ? { only: input.environment }
          : { except: lookup.environmentUrls.map((u) => u.environment) }
      );
  if (!trace) {
    return { trace: null, request: null };
  }
  const request = await requestLookup({
    projectId: input.projectId,
    lookupId: lookup.id,
    trace,
    viewer: input.viewer,
    portal: false
  });
  return {
    trace: { id: trace.id, name: trace.name, dateCreated: trace.dateCreated },
    request
  };
}
