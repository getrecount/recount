// Against PGlite with the real migrations. The email provider is stubbed; codes
// are read off what it was asked to send.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
const sendSignInCodeEmail = vi.hoisted(() =>
  vi.fn(
    async (_: {
      email: string;
      code: string;
      portal?: { teamName: string; portalName: string | null } | null;
    }) => undefined
  )
);
vi.mock('./email', () => ({ sendSignInCodeEmail }));
const teamForHostname = vi.hoisted(() =>
  vi.fn(async (_: string) => null as { teamSlug: string } | null)
);
const { setPlugins } = await import('@/plugins');
setPlugins([
  {
    name: 'domains',
    portalHosts: { teamForHostname, hostnameForTeam: async () => null }
  }
]);

const { default: db } = await import('./database');
const {
  CODE_TTL_MS,
  DEVICE_TTL_MS,
  MAX_ATTEMPTS,
  SESSION_TTL_MS,
  deleteSession,
  findSession,
  requestCode,
  sweepAuth,
  verifyCode
} = await import('./auth');

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const NOW = new Date(Date.UTC(2026, 10, 1));
const later = (ms: number) => new Date(NOW.getTime() + ms);

const EMAIL = 'jordan@example.com';
const lastCode = () => sendSignInCodeEmail.mock.calls.at(-1)![0].code;
const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

async function existingUser(email = EMAIL) {
  const [user] = await db
    .insert(schema.users)
    .values({ email, firstName: 'Jordan', lastName: 'Lee' })
    .returning();
  return user;
}

beforeEach(async () => {
  sendSignInCodeEmail.mockReset();
  teamForHostname.mockReset();
  teamForHostname.mockResolvedValue(null);
  await db.delete(schema.authCodes);
  await db.delete(schema.trustedDevices);
  await db.delete(schema.portalInvitations);
  await db.delete(schema.portalMembers);
  await db.delete(schema.portals);
  await db.delete(schema.teams);
  await db.delete(schema.users);
});

describe('asking for a code', () => {
  test('emails a 6-digit code to the address, lowercased', async () => {
    await requestCode('  Jordan@Example.com ', {}, NOW);
    expect(sendSignInCodeEmail).toHaveBeenCalledTimes(1);
    const { email, code } = sendSignInCodeEmail.mock.calls[0][0];
    expect(email).toBe(EMAIL);
    expect(code).toMatch(/^\d{6}$/);
  });

  test('keeps only a hash of the code', async () => {
    await requestCode(EMAIL, {}, NOW);
    const [row] = await db.select().from(schema.authCodes);
    expect(row.codeHash).not.toContain(lastCode());
    expect(row.codeHash).toMatch(/^[0-9a-f]{64}$/);
  });

  test('stops after three in ten minutes, and allows more later', async () => {
    for (let i = 0; i < 3; i++) {
      await requestCode(EMAIL, {}, later(i * MINUTE));
    }
    await expect(
      requestCode(EMAIL, {}, later(3 * MINUTE))
    ).rejects.toMatchObject({ name: 'TooManyRequests' });
    expect(sendSignInCodeEmail).toHaveBeenCalledTimes(3);

    await requestCode(EMAIL, {}, later(11 * MINUTE));
    expect(sendSignInCodeEmail).toHaveBeenCalledTimes(4);
  });

  test('stops after ten in a day, until the day has passed', async () => {
    for (let i = 0; i < 10; i++) {
      await requestCode(EMAIL, {}, later(i * 15 * MINUTE));
    }
    await expect(
      requestCode(EMAIL, {}, later(12 * 60 * MINUTE))
    ).rejects.toMatchObject({ name: 'TooManyRequests' });

    await requestCode(EMAIL, {}, later(DAY + MINUTE));
    expect(sendSignInCodeEmail).toHaveBeenCalledTimes(11);
  });

  test("codes that signed someone in don't count", async () => {
    await existingUser();
    // Signing in on a few devices, one after another.
    for (let i = 0; i < 5; i++) {
      const { attemptId } = await requestCode(EMAIL, {}, later(i * MINUTE));
      await verifyCode({ attemptId, code: lastCode() }, later(i * MINUTE));
    }
    await requestCode(EMAIL, {}, later(5 * MINUTE));
    expect(sendSignInCodeEmail).toHaveBeenCalledTimes(6);
  });

  test('asked for all at once, still only so many are sent', async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => requestCode(EMAIL, {}, NOW))
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(3);
    expect(sendSignInCodeEmail).toHaveBeenCalledTimes(3);
    expect(await db.select().from(schema.authCodes)).toHaveLength(3);
  });

  test("one address's limit doesn't hold up another's", async () => {
    for (let i = 0; i < 3; i++) {
      await requestCode(EMAIL, {}, NOW);
    }
    await requestCode('sam@example.com', {}, NOW);
    expect(sendSignInCodeEmail).toHaveBeenCalledTimes(4);
  });

  test("a code that couldn't be sent doesn't count", async () => {
    sendSignInCodeEmail.mockRejectedValueOnce(new Error('provider down'));
    await expect(requestCode(EMAIL, {}, NOW)).rejects.toThrow('provider down');
    expect(await db.select().from(schema.authCodes)).toHaveLength(0);
  });
});

describe('verifying a code', () => {
  test('signs an existing user in, with a session that finds them', async () => {
    const user = await existingUser();
    const { attemptId } = await requestCode(EMAIL, {}, NOW);

    const result = await verifyCode({ attemptId, code: lastCode() }, NOW);

    expect(result.status).toBe('signed_in');
    if (result.status !== 'signed_in') {
      return;
    }
    expect(result.user.id).toBe(user.id);
    expect(result.expires).toEqual(later(SESSION_TTL_MS));
    const found = await findSession(result.token, NOW);
    expect(found?.id).toBe(user.id);
  });

  test('records the sign-in on the session and the account, address and all', async () => {
    await existingUser();
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    const result = await verifyCode(
      {
        attemptId,
        code: lastCode(),
        userAgent: 'Browser',
        ip: '::ffff:203.0.113.7'
      },
      NOW
    );

    const [session] = await db.select().from(schema.sessions);
    expect(session).toMatchObject({ userAgent: 'Browser', ip: '203.0.113.7' });
    const [account] = await db.select().from(schema.users);
    expect(account.lastSignInAt).toEqual(NOW);
    expect(account.lastSignInIp).toBe('203.0.113.7');
    // What comes back is the account as it now is.
    expect(result).toMatchObject({
      user: { lastSignInAt: NOW, lastSignInIp: '203.0.113.7' }
    });
  });

  test('keeps only the latest sign-in on the account, and it outlasts the session', async () => {
    await existingUser();
    for (const [i, ip] of ['198.51.100.1', '2001:db8::1'].entries()) {
      const { attemptId } = await requestCode(EMAIL, {}, later(i * MINUTE));
      await verifyCode({ attemptId, code: lastCode(), ip }, later(i * MINUTE));
    }
    await db.delete(schema.sessions);

    const [account] = await db.select().from(schema.users);
    expect(account.lastSignInAt).toEqual(later(MINUTE));
    expect(account.lastSignInIp).toBe('2001:db8::1');
  });

  test('keeps only a hash of the session token', async () => {
    await existingUser();
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    const result = await verifyCode({ attemptId, code: lastCode() }, NOW);
    const [row] = await db.select().from(schema.sessions);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(
      (result as { token: string }).token
    );
  });

  test('refuses a wrong code, and the right one still works after', async () => {
    await existingUser();
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    const code = lastCode();

    await expect(
      verifyCode({ attemptId, code: wrong(code) }, NOW)
    ).rejects.toMatchObject({ name: 'BadRequest' });
    const result = await verifyCode({ attemptId, code }, NOW);
    expect(result.status).toBe('signed_in');
  });

  test('is dead after too many wrong guesses, even for the right code', async () => {
    await existingUser();
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    const code = lastCode();

    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await expect(
        verifyCode({ attemptId, code: wrong(code) }, NOW)
      ).rejects.toThrow("isn't right");
    }
    await expect(verifyCode({ attemptId, code }, NOW)).rejects.toThrow(
      'expired'
    );
    expect(await db.select().from(schema.sessions)).toHaveLength(0);
  });

  test('refuses a code once it has expired', async () => {
    await existingUser();
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    await expect(
      verifyCode({ attemptId, code: lastCode() }, later(CODE_TTL_MS))
    ).rejects.toThrow('expired');
  });

  test('works once only', async () => {
    await existingUser();
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    const code = lastCode();
    await verifyCode({ attemptId, code }, NOW);
    await expect(verifyCode({ attemptId, code }, NOW)).rejects.toThrow(
      'expired'
    );
  });

  test("is no use with another request's attempt id", async () => {
    await existingUser();
    await existingUser('sam@example.com');
    await requestCode(EMAIL, {}, NOW);
    const jordansCode = lastCode();
    let sams = await requestCode('sam@example.com', {}, NOW);
    // Once in a million, both get the same digits.
    if (lastCode() === jordansCode) {
      sams = await requestCode('sam@example.com', {}, NOW);
    }
    await expect(
      verifyCode({ attemptId: sams.attemptId, code: jordansCode }, NOW)
    ).rejects.toThrow("isn't right");
  });

  test('refuses an attempt id that was never issued', async () => {
    await expect(
      verifyCode(
        { attemptId: '00000000-0000-4000-8000-000000000000', code: '123456' },
        NOW
      )
    ).rejects.toThrow('expired');
  });
});

describe('a sign-in that fails part-way', () => {
  // Makes every new session fail, as a database fault would.
  async function breakSessions() {
    await db.execute(`
      create or replace function fail_session() returns trigger as $$
      begin raise exception 'sessions are down'; end;
      $$ language plpgsql
    `);
    await db.execute(`
      create trigger fail_session before insert on sessions
        for each row execute function fail_session()
    `);
  }
  const mendSessions = () =>
    db.execute('drop trigger if exists fail_session on sessions');

  test("doesn't use the code up, or leave an account half made", async () => {
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    const input = {
      attemptId,
      code: lastCode(),
      firstName: 'Jordan',
      lastName: 'Lee'
    };

    await breakSessions();
    try {
      await expect(verifyCode(input, NOW)).rejects.toThrow();
    } finally {
      await mendSessions();
    }
    expect(await db.select().from(schema.users)).toHaveLength(0);

    const result = await verifyCode(input, NOW);
    expect(result.status).toBe('signed_in');
    expect(await db.select().from(schema.users)).toHaveLength(1);
  });
});

describe('a new account', () => {
  test('asks for a name first, without using up the code or a guess', async () => {
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    const code = lastCode();

    for (let i = 0; i < MAX_ATTEMPTS + 1; i++) {
      const result = await verifyCode({ attemptId, code }, NOW);
      expect(result).toEqual({ status: 'profile_required' });
    }
    expect(await db.select().from(schema.users)).toHaveLength(0);

    const result = await verifyCode(
      { attemptId, code, firstName: 'Jordan', lastName: 'Lee' },
      NOW
    );
    expect(result.status).toBe('signed_in');
  });

  test('is made with the address the code was sent to', async () => {
    const { attemptId } = await requestCode('Jordan@Example.com', {}, NOW);
    const result = await verifyCode(
      { attemptId, code: lastCode(), firstName: 'Jordan', lastName: 'Lee' },
      NOW
    );
    const [user] = await db.select().from(schema.users);
    expect(user).toMatchObject({
      email: EMAIL,
      firstName: 'Jordan',
      lastName: 'Lee'
    });
    expect(result.status === 'signed_in' && result.user.id).toBe(user.id);
  });

  test("a wrong code doesn't say whether there's an account", async () => {
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    await expect(
      verifyCode({ attemptId, code: wrong(lastCode()) }, NOW)
    ).rejects.toThrow("isn't right");
  });
});

describe('an address saved in another case', () => {
  test('signs in to the account it already has', async () => {
    const user = await existingUser('Jordan@Example.com');
    const { attemptId } = await requestCode(EMAIL, {}, NOW);
    const result = await verifyCode({ attemptId, code: lastCode() }, NOW);
    expect(result.status === 'signed_in' && result.user.id).toBe(user.id);
    expect(await db.select().from(schema.users)).toHaveLength(1);
  });
});

describe("asking for a code on a team's portals", () => {
  const PORTAL_HOST = 'https://northwind.recount.example.org';
  const onPortal = { origin: PORTAL_HOST, portalSlug: 'harbour' };
  let portal: string;
  let owner: string;

  beforeEach(async () => {
    [{ id: owner }] = await db
      .insert(schema.users)
      .values({ email: 'owner@northwind.com', firstName: 'O', lastName: 'W' })
      .returning({ id: schema.users.id });
    const [{ id: team }] = await db
      .insert(schema.teams)
      .values({ slug: 'northwind', name: 'Northwind Automation', owner })
      .returning({ id: schema.teams.id });
    // A portal is the team's: it needs no project to be signed in to.
    [{ id: portal }] = await db
      .insert(schema.portals)
      .values({ team, name: 'Harbour & Pine', slug: 'harbour' })
      .returning({ id: schema.portals.id });
  });

  // Portal emails aren't waited for.
  const emailsSent = (count: number) =>
    vi.waitFor(() => expect(sendSignInCodeEmail).toHaveBeenCalledTimes(count));
  // For when none should go: gives one a moment to.
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

  test("sends a portal's member one, in the portal's name", async () => {
    const user = await existingUser();
    await db.insert(schema.portalMembers).values({ portal, user: user.id });

    const { attemptId } = await requestCode(EMAIL, onPortal, NOW);
    await emailsSent(1);
    expect(sendSignInCodeEmail.mock.calls[0][0].portal).toEqual({
      teamName: 'Northwind Automation',
      portalName: 'Harbour & Pine'
    });
    const result = await verifyCode({ attemptId, code: lastCode() }, NOW);
    expect(result.status).toBe('signed_in');
  });

  test("a portal code that couldn't be sent doesn't count", async () => {
    const user = await existingUser();
    await db.insert(schema.portalMembers).values({ portal, user: user.id });
    sendSignInCodeEmail.mockRejectedValueOnce(new Error('provider down'));

    // Asking still answers as if it went: nothing's waited for.
    await expect(requestCode(EMAIL, onPortal, NOW)).resolves.toEqual({
      attemptId: expect.any(String)
    });
    await vi.waitFor(async () =>
      expect(await db.select().from(schema.authCodes)).toHaveLength(0)
    );
  });

  test('sends someone invited to a portal one', async () => {
    await db.insert(schema.portalInvitations).values({
      portal,
      email: 'Jordan@Example.com',
      token: 'tok',
      invitedBy: owner,
      dateExpires: later(DAY)
    });
    await requestCode(EMAIL, onPortal, NOW);
    await emailsSent(1);
  });

  test("sends the team's own people one", async () => {
    const member = await existingUser();
    const [{ id: team }] = await db.select().from(schema.teams);
    await db.insert(schema.teamMembers).values({ team, user: member.id });

    await requestCode('owner@northwind.com', onPortal, NOW);
    await requestCode(EMAIL, onPortal, NOW);
    await emailsSent(2);
  });

  test("sends nothing from a portal address that's nobody's", async () => {
    await existingUser();
    const { attemptId } = await requestCode(
      EMAIL,
      { origin: 'https://nobody.recount.example.org' },
      NOW
    );
    await settled();
    expect(sendSignInCodeEmail).not.toHaveBeenCalled();
    await expect(
      verifyCode({ attemptId, code: '123456' }, NOW)
    ).rejects.toThrow("isn't right");
  });

  test('sends a stranger nothing, and answers just the same', async () => {
    await existingUser();
    const { attemptId } = await requestCode(EMAIL, onPortal, NOW);
    await settled();

    expect(sendSignInCodeEmail).not.toHaveBeenCalled();
    expect(attemptId).toMatch(/^[0-9a-f-]{36}$/);
    // Every guess is wrong, as a wrong guess at a real code would be.
    await expect(
      verifyCode({ attemptId, code: '123456' }, NOW)
    ).rejects.toThrow("isn't right");
  });

  test('sends nothing for an invitation that has lapsed', async () => {
    await db.insert(schema.portalInvitations).values({
      portal,
      email: EMAIL,
      token: 'tok',
      invitedBy: owner,
      dateExpires: NOW
    });
    await requestCode(EMAIL, onPortal, NOW);
    await settled();
    expect(sendSignInCodeEmail).not.toHaveBeenCalled();
  });

  test("sends nothing to a member of another team's portal", async () => {
    const user = await existingUser();
    await db.insert(schema.portalMembers).values({ portal, user: user.id });
    await requestCode(
      EMAIL,
      { origin: 'https://someone-else.recount.example.org' },
      NOW
    );
    await settled();
    expect(sendSignInCodeEmail).not.toHaveBeenCalled();
  });

  test("counts a stranger's requests against the address like anyone's", async () => {
    for (let i = 0; i < 3; i++) {
      await requestCode(EMAIL, onPortal, NOW);
    }
    await expect(requestCode(EMAIL, onPortal, NOW)).rejects.toMatchObject({
      name: 'TooManyRequests'
    });
  });

  test("goes by a host a plugin serves the team's portals on too", async () => {
    teamForHostname.mockResolvedValue({ teamSlug: 'northwind' });
    await existingUser();
    await requestCode(EMAIL, { origin: 'https://portals.northwind.com' }, NOW);
    await settled();
    expect(teamForHostname).toHaveBeenCalledWith('portals.northwind.com');
    expect(sendSignInCodeEmail).not.toHaveBeenCalled();
  });

  test('sends anyone one from the app itself', async () => {
    await requestCode(
      EMAIL,
      { origin: 'https://app.recount.example.org' },
      NOW
    );
    expect(sendSignInCodeEmail).toHaveBeenCalledTimes(1);
    expect(sendSignInCodeEmail.mock.calls[0][0].portal).toBeUndefined();
    expect(teamForHostname).not.toHaveBeenCalled();
  });
});

describe('a trusted device', () => {
  // Signs in from a browser, returning its device token.
  async function signInHere(at = NOW, deviceToken?: string) {
    const { attemptId } = await requestCode(EMAIL, { deviceToken }, at);
    const result = await verifyCode(
      { attemptId, code: lastCode(), deviceToken },
      at
    );
    if (result.status !== 'signed_in') {
      throw new Error('not signed in');
    }
    return result.device.token;
  }
  // Someone else asking in the address's name until it's used up.
  async function useUpAddress(at: Date) {
    for (let i = 0; i < 3; i++) {
      await requestCode(EMAIL, {}, at);
    }
    await expect(requestCode(EMAIL, {}, at)).rejects.toMatchObject({
      name: 'TooManyRequests'
    });
  }

  beforeEach(() => existingUser());

  test("can still ask for a code when someone else has used up the address's limit", async () => {
    const device = await signInHere();
    await useUpAddress(later(DAY));
    const { attemptId } = await requestCode(
      EMAIL,
      { deviceToken: device },
      later(DAY)
    );
    const result = await verifyCode(
      { attemptId, code: lastCode(), deviceToken: device },
      later(DAY)
    );
    expect(result.status).toBe('signed_in');
  });

  test("has a limit of its own, and doesn't use up the address's", async () => {
    const device = await signInHere();
    for (let i = 0; i < 3; i++) {
      await requestCode(EMAIL, { deviceToken: device }, later(DAY));
    }
    await expect(
      requestCode(EMAIL, { deviceToken: device }, later(DAY))
    ).rejects.toMatchObject({ name: 'TooManyRequests' });
    // Anyone else still has the address's three.
    for (let i = 0; i < 3; i++) {
      await requestCode(EMAIL, {}, later(DAY));
    }
  });

  test('is only trusted with the address it signed in with', async () => {
    const device = await signInHere();
    for (let i = 0; i < 3; i++) {
      await requestCode('sam@example.com', {}, NOW);
    }
    await expect(
      requestCode('sam@example.com', { deviceToken: device }, NOW)
    ).rejects.toMatchObject({ name: 'TooManyRequests' });
  });

  test("counts for nothing with a token that isn't one", async () => {
    await useUpAddress(NOW);
    await expect(
      requestCode(EMAIL, { deviceToken: 'made-up' }, NOW)
    ).rejects.toMatchObject({ name: 'TooManyRequests' });
  });

  test('lapses after a year, unless it signs in again', async () => {
    expect(DEVICE_TTL_MS).toBe(365 * DAY);
    const device = await signInHere();
    await useUpAddress(later(DEVICE_TTL_MS - DAY));
    await requestCode(
      EMAIL,
      { deviceToken: device },
      later(DEVICE_TTL_MS - MINUTE)
    );
    await useUpAddress(later(DEVICE_TTL_MS));
    await expect(
      requestCode(EMAIL, { deviceToken: device }, later(DEVICE_TTL_MS))
    ).rejects.toMatchObject({ name: 'TooManyRequests' });
  });

  test('stays the same device on signing in again, under a new token', async () => {
    const first = await signInHere();
    const second = await signInHere(later(200 * DAY), first);
    expect(second).not.toBe(first);
    const rows = await db.select().from(schema.trustedDevices);
    expect(rows).toHaveLength(1);
    expect(rows[0].dateExpires).toEqual(later(200 * DAY + DEVICE_TTL_MS));

    // The old token's no longer good; the new one is, past the first year.
    const at = later(DEVICE_TTL_MS + DAY);
    await useUpAddress(at);
    await expect(
      requestCode(EMAIL, { deviceToken: first }, at)
    ).rejects.toMatchObject({ name: 'TooManyRequests' });
    await requestCode(EMAIL, { deviceToken: second }, at);
  });

  test('signing in with another address, is trusted with that one instead', async () => {
    const jordans = await signInHere();
    await existingUser('sam@example.com');
    const { attemptId } = await requestCode(
      'sam@example.com',
      { deviceToken: jordans },
      NOW
    );
    const result = await verifyCode(
      { attemptId, code: lastCode(), deviceToken: jordans },
      NOW
    );
    if (result.status !== 'signed_in') {
      throw new Error('not signed in');
    }
    // A device of Sam's, not Jordan's taken over.
    const rows = await db.select().from(schema.trustedDevices);
    expect(rows.map((r) => r.email).sort()).toEqual([EMAIL, 'sam@example.com']);
    for (let i = 0; i < 3; i++) {
      await requestCode('sam@example.com', {}, later(DAY));
    }
    await requestCode(
      'sam@example.com',
      { deviceToken: result.device.token },
      later(DAY)
    );
  });

  test('that has lapsed is swept away', async () => {
    await signInHere();
    expect(await sweepAuth(later(DEVICE_TTL_MS + MINUTE))).toMatchObject({
      devices: 1
    });
    expect(await db.select().from(schema.trustedDevices)).toHaveLength(0);
  });
});

describe('sessions', () => {
  async function signIn(at = NOW) {
    await existingUser();
    const { attemptId } = await requestCode(EMAIL, {}, at);
    const result = await verifyCode({ attemptId, code: lastCode() }, at);
    if (result.status !== 'signed_in') {
      throw new Error('not signed in');
    }
    // The account as signing in left it.
    return { user: result.user, token: result.token };
  }

  test("don't find anyone for a token that was never issued", async () => {
    await signIn();
    expect(await findSession('not-a-token', NOW)).toBeNull();
  });

  test('last seven days', async () => {
    expect(SESSION_TTL_MS).toBe(7 * DAY);
    const { user, token } = await signIn();
    expect(await findSession(token, later(7 * DAY - MINUTE))).toEqual(user);
    expect(await findSession(token, later(7 * DAY))).toBeNull();
  });

  test('last no longer for being used', async () => {
    const { token } = await signIn();
    for (let day = 1; day < 7; day++) {
      expect(await findSession(token, later(day * DAY))).not.toBeNull();
    }
    expect(await findSession(token, later(7 * DAY))).toBeNull();
    const [row] = await db.select().from(schema.sessions);
    expect(row.dateExpires).toEqual(later(7 * DAY));
  });

  test('end on sign-out', async () => {
    const { token } = await signIn();
    await deleteSession(token);
    expect(await findSession(token, NOW)).toBeNull();
  });

  test('go with the account', async () => {
    const { user, token } = await signIn();
    await db.delete(schema.users).where(eq(schema.users.id, user.id));
    expect(await findSession(token, NOW)).toBeNull();
    expect(await db.select().from(schema.sessions)).toHaveLength(0);
  });

  test('that have lapsed are swept away, with codes a day old', async () => {
    const { user } = await signIn();
    await requestCode('sam@example.com', {}, later(DAY));
    const at = later(SESSION_TTL_MS + DAY);
    // One that's still good then, signed in to later.
    const { attemptId } = await requestCode(EMAIL, {}, later(5 * DAY));
    await verifyCode({ attemptId, code: lastCode() }, later(5 * DAY));

    expect(await sweepAuth(at)).toEqual({
      codes: 3,
      sessions: 1,
      devices: 0
    });
    const left = await db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.user, user.id));
    expect(left).toHaveLength(1);
    expect(await db.select().from(schema.authCodes)).toHaveLength(0);
  });

  test("a sweep leaves alone what's still in use", async () => {
    const { token } = await signIn();
    await requestCode('sam@example.com', {}, NOW);
    expect(await sweepAuth(later(60 * MINUTE))).toEqual({
      codes: 0,
      sessions: 0,
      devices: 0
    });
    expect(await findSession(token, later(60 * MINUTE))).not.toBeNull();
  });
});
