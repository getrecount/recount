import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { and, eq, gt, gte, isNull, lt, sql } from 'drizzle-orm';
import type { InferSelectModel } from 'drizzle-orm';
import { authCodes, sessions, trustedDevices, users } from 'db';

import ApiError from '@/ApiError';
import { sameHash } from '@/utils/sameHash';
import logger from './logger';
import db from './database';
import { sendSignInCodeEmail } from './email';
import {
  canSignInToPortals,
  portalName,
  portalTeamForOrigin
} from './portalHosts';
import { findUserByEmail } from './userEmails';

// Passwordless sign-in: a 6-digit code emailed to the address, then a session.
//
// A code only works with the attempt id given to the requesting browser, for
// ten minutes and a few guesses. Overall guessing is bounded by how many codes
// one address can have outstanding.
//
// That limit is per address, so someone spamming requests could lock the
// owner out; per-requester limits wouldn't bound guesses. So a trusted device
// (a browser that signed in with the address before) gets its own limit.

type User = InferSelectModel<typeof users>;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export const CODE_TTL_MS = 10 * MINUTE;
export const MAX_ATTEMPTS = 5;
const CODES_PER_TEN_MINUTES = 3;
const CODES_PER_DAY = 10;

export const SESSION_TTL_MS = 7 * DAY;

// Renewed on each sign-in.
export const DEVICE_TTL_MS = 365 * DAY;

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

// Salted with the attempt id.
const hashCode = (attemptId: string, code: string) =>
  sha256(`${attemptId}:${code}`);

export type SignInContext = {
  origin?: string;
  portalSlug?: string;
  deviceToken?: string | null;
};

type Executor = Pick<typeof db, 'select' | 'insert' | 'update' | 'delete'>;

// On a team's portal, only people with a reason to be there get a code.
// Everyone else still gets an attempt id (for an unsendable code), so the
// response doesn't reveal who has access.
export async function requestCode(
  rawEmail: string,
  context: SignInContext = {},
  now: Date = new Date()
): Promise<{ attemptId: string }> {
  const email = normaliseEmail(rawEmail);
  const { onPortalHost, team } = await portalTeamForOrigin(context.origin);
  const expected = onPortalHost
    ? !!team && (await canSignInToPortals(team, email, now))
    : true;

  const attemptId = randomUUID();
  const code = randomInt(0, 1_000_000).toString().padStart(6, '0');

  await db.transaction(async (tx) => {
    // Serialises requests per address so the outstanding-code count holds.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${email}))`);

    // Trusted devices count their own codes; everyone else shares the address's.
    const device = context.deviceToken
      ? await findTrustedDevice(tx, email, context.deviceToken, now)
      : null;

    // Codes still guessable, and ones that expired unused. Not ones that
    // signed in, so signing in on several devices doesn't use the limit up.
    const [out] = await tx
      .select({
        today: sql<number>`count(*)::int`.mapWith(Number),
        lately: sql<number>`count(*) filter (where ${gte(
          authCodes.dateCreated,
          new Date(now.getTime() - 10 * MINUTE)
        )})::int`.mapWith(Number)
      })
      .from(authCodes)
      .where(
        and(
          eq(authCodes.email, email),
          device ? eq(authCodes.device, device) : isNull(authCodes.device),
          isNull(authCodes.dateConsumed),
          gte(authCodes.dateCreated, new Date(now.getTime() - DAY))
        )
      );
    if (out.lately >= CODES_PER_TEN_MINUTES || out.today >= CODES_PER_DAY) {
      throw new ApiError(
        'TooManyRequests',
        'Too many codes requested for this email. Try again later.'
      );
    }

    await tx.insert(authCodes).values({
      id: attemptId,
      email,
      // Nothing hashes to this.
      codeHash: expected
        ? hashCode(attemptId, code)
        : randomBytes(32).toString('hex'),
      dateCreated: now,
      dateExpires: new Date(now.getTime() + CODE_TTL_MS),
      device
    });
  });

  if (onPortalHost) {
    // Not awaited, so timing doesn't reveal whether an email went. Unsent
    // codes mustn't count against the address.
    if (expected && team) {
      void portalName(team, context.portalSlug)
        .then((name) =>
          sendSignInCodeEmail({
            email,
            code,
            portal: { teamName: team.name, portalName: name }
          })
        )
        .catch(async (err) => {
          logger.error('Portal sign-in code email not sent', { err });
          await db.delete(authCodes).where(eq(authCodes.id, attemptId));
        })
        .catch((err) =>
          logger.error('Unsent portal sign-in code not cleared', { err })
        );
    }
    return { attemptId };
  }

  try {
    await sendSignInCodeEmail({ email, code });
  } catch (err) {
    await db.delete(authCodes).where(eq(authCodes.id, attemptId));
    throw err;
  }

  return { attemptId };
}

export type VerifyResult =
  | {
      status: 'signed_in';
      user: User;
      token: string;
      expires: Date;
      device: { token: string; expires: Date };
    }
  // Correct code but no account or name to create one: ask and verify again.
  // The code isn't consumed.
  | { status: 'profile_required' };

export async function verifyCode(
  input: {
    attemptId: string;
    code: string;
    firstName?: string;
    lastName?: string;
    userAgent?: string | null;
    ip?: string | null;
    deviceToken?: string | null;
  },
  now: Date = new Date()
): Promise<VerifyResult> {
  const live = and(
    eq(authCodes.id, input.attemptId),
    isNull(authCodes.dateConsumed),
    gt(authCodes.dateExpires, now)
  );

  // Counted before checking, in one statement, so concurrent guesses can't
  // share an attempt.
  const [attempt] = await db
    .update(authCodes)
    .set({ attempts: sql`${authCodes.attempts} + 1` })
    .where(and(live, lt(authCodes.attempts, MAX_ATTEMPTS)))
    .returning();

  if (!attempt) {
    throw new ApiError(
      'BadRequest',
      'That code has expired. Request a new one.'
    );
  }
  if (!sameHash(attempt.codeHash, hashCode(attempt.id, input.code))) {
    throw new ApiError(
      'BadRequest',
      "That code isn't right. Check it and try again."
    );
  }

  const existing = await findUserByEmail(attempt.email);
  const { firstName, lastName } = input;

  if (!existing && !(firstName && lastName)) {
    // A correct answer isn't a guess: refund the attempt.
    await db
      .update(authCodes)
      .set({ attempts: sql`${authCodes.attempts} - 1` })
      .where(eq(authCodes.id, attempt.id));
    return { status: 'profile_required' };
  }

  // Atomic, so a failure can't leave the code spent with nobody signed in.
  return db.transaction(async (tx) => {
    // Single use: the first request wins.
    const [consumed] = await tx
      .update(authCodes)
      .set({ dateConsumed: now })
      .where(live)
      .returning({ id: authCodes.id });
    if (!consumed) {
      throw new ApiError(
        'BadRequest',
        'That code has expired. Request a new one.'
      );
    }

    const client = {
      userAgent: input.userAgent ?? null,
      ip: normaliseIp(input.ip)
    };
    const account =
      existing ?? (await createUser(tx, attempt.email, firstName!, lastName!));
    const user = await recordSignIn(tx, account.id, client.ip, now);
    const session = await createSession(user.id, client, now, tx);
    const device = await trustDevice(
      tx,
      attempt.email,
      input.deviceToken ?? null,
      now
    );
    return { status: 'signed_in', user, ...session, device };
  });
}

async function createUser(
  tx: Executor,
  email: string,
  firstName: string,
  lastName: string
): Promise<User> {
  const [created] = await tx
    .insert(users)
    .values({ email, firstName, lastName })
    .onConflictDoNothing({ target: users.email })
    .returning();
  if (created) {
    return created;
  }
  // Created concurrently by another request for the same address.
  const made = await findUserByEmail(email, tx);
  if (!made) {
    throw new Error(`No account for ${email} after a conflict making one`);
  }
  return made;
}

async function recordSignIn(
  tx: Executor,
  userId: string,
  ip: string | null,
  now: Date
): Promise<User> {
  const [user] = await tx
    .update(users)
    .set({ lastSignInAt: now, lastSignInIp: ip })
    .where(eq(users.id, userId))
    .returning();
  if (!user) {
    throw new Error(`No account ${userId} to record a sign-in for`);
  }
  return user;
}

// Unwraps IPv4-mapped IPv6 (::ffff:203.0.113.7) and caps the length.
function normaliseIp(ip: string | null | undefined): string | null {
  if (!ip) {
    return null;
  }
  return (ip.startsWith('::ffff:') ? ip.slice(7) : ip).slice(0, 64);
}

export async function createSession(
  userId: string,
  client: { userAgent: string | null; ip: string | null },
  now: Date = new Date(),
  executor: Executor = db
): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  await executor.insert(sessions).values({
    user: userId,
    tokenHash: sha256(token),
    userAgent: client.userAgent?.slice(0, 500) ?? null,
    ip: client.ip,
    dateCreated: now,
    dateExpires: expires
  });
  return { token, expires };
}

const liveDevice = (email: string, token: string, now: Date) =>
  and(
    eq(trustedDevices.tokenHash, sha256(token)),
    eq(trustedDevices.email, email),
    gt(trustedDevices.dateExpires, now)
  );

async function findTrustedDevice(
  executor: Executor,
  email: string,
  token: string,
  now: Date
): Promise<string | null> {
  const [row] = await executor
    .select({ id: trustedDevices.id })
    .from(trustedDevices)
    .where(liveDevice(email, token, now))
    .limit(1);
  return row?.id ?? null;
}

// Extends the device if already trusted, under a new token. A cookie holds one
// token, so a browser trusts one address at a time; the previous one lapses.
async function trustDevice(
  executor: Executor,
  email: string,
  previousToken: string | null,
  now: Date
): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + DEVICE_TTL_MS);
  const renewal = { tokenHash: sha256(token), dateExpires: expires };

  if (previousToken) {
    const [kept] = await executor
      .update(trustedDevices)
      .set(renewal)
      .where(liveDevice(email, previousToken, now))
      .returning({ id: trustedDevices.id });
    if (kept) {
      return { token, expires };
    }
  }
  await executor
    .insert(trustedDevices)
    .values({ email, ...renewal, dateCreated: now });
  return { token, expires };
}

export async function findSession(
  token: string,
  now: Date = new Date()
): Promise<User | null> {
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.user))
    .where(
      and(eq(sessions.tokenHash, sha256(token)), gt(sessions.dateExpires, now))
    )
    .limit(1);
  return row?.user ?? null;
}

export async function deleteSession(token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

// Removes codes no longer counted toward limits, and lapsed sessions and
// devices. Returns counts.
export async function sweepAuth(
  now: Date = new Date()
): Promise<{ codes: number; sessions: number; devices: number }> {
  const codes = await db
    .delete(authCodes)
    .where(lt(authCodes.dateCreated, new Date(now.getTime() - DAY)))
    .returning({ id: authCodes.id });
  const lapsed = await db
    .delete(sessions)
    .where(lt(sessions.dateExpires, now))
    .returning({ id: sessions.id });
  const devices = await db
    .delete(trustedDevices)
    .where(lt(trustedDevices.dateExpires, now))
    .returning({ id: trustedDevices.id });
  return {
    codes: codes.length,
    sessions: lapsed.length,
    devices: devices.length
  };
}

const SWEEP_EVERY_MS = 60 * MINUTE;

export function startAuthSweep(): () => void {
  const timer = setInterval(() => {
    sweepAuth().catch((err) => logger.error('Auth sweep failed', { err }));
  }, SWEEP_EVERY_MS);
  timer.unref();
  return () => clearInterval(timer);
}
