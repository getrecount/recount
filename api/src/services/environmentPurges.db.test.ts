// Against PGlite with the real migrations. The email is stubbed; codes are read
// off what it was asked to send.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);
vi.mock('./email', () => ({ sendEnvironmentPurgeCodeEmail: vi.fn() }));

const { default: db } = await import('./database');
const {
  CODE_TTL_MS,
  LEASE_MS,
  MAX_ATTEMPTS,
  RUN_BUDGET_MS,
  createEnvironmentPurges
} = await import('./environmentPurges');

type SendCode = Parameters<typeof createEnvironmentPurges>[0]['sendCode'];
type Run = Parameters<typeof createEnvironmentPurges>[0]['run'];

const MINUTE = 60_000;
const NOW = new Date(Date.UTC(2026, 10, 1));
const later = (ms: number) => new Date(NOW.getTime() + ms);

const sendCode = vi.fn<SendCode>(async () => undefined);
const lastCode = () => sendCode.mock.calls.at(-1)![0].code;
const wrong = (code: string) => (code === '000000' ? '000001' : '000000');

let service: ReturnType<typeof createEnvironmentPurges>;
let admin: { id: string; email: string };
let otherAdmin: { id: string; email: string };
let project: { id: string; name: string; teamName: string };

async function trace(environment: string | null, dateCreated: Date) {
  const [row] = await db
    .insert(schema.traces)
    .values({
      project: project.id,
      name: 'invoice-extract',
      environment,
      dateCreated,
      dateExpires: new Date('2099-01-01T00:00:00Z')
    })
    .returning({ id: schema.traces.id });
  return row.id;
}

const request = (environment = 'staging', requester = admin, now = NOW) =>
  service.requestPurge({ project, environment, requester }, now);

const confirm = (
  purgeId: string,
  code: string,
  now = NOW,
  requesterId = admin.id
) =>
  service.confirmPurge(
    { projectId: project.id, purgeId, requesterId, code },
    now
  );

async function purgeRow(id: string) {
  const [row] = await db
    .select()
    .from(schema.environmentPurges)
    .where(eq(schema.environmentPurges.id, id));
  return row;
}

beforeEach(async () => {
  sendCode.mockReset();
  sendCode.mockResolvedValue(undefined);
  service = createEnvironmentPurges({
    db,
    sendCode,
    run: schema.runEnvironmentPurge
  });
  await db.delete(schema.environmentPurges);
  await db.delete(schema.traces);
  await db.delete(schema.projects);
  await db.delete(schema.teams);
  await db.delete(schema.users);
  const [a, b] = await db
    .insert(schema.users)
    .values([
      { email: 'avery@example.com', firstName: 'Avery', lastName: 'Admin' },
      { email: 'blake@example.com', firstName: 'Blake', lastName: 'Admin' }
    ])
    .returning();
  admin = { id: a.id, email: a.email };
  otherAdmin = { id: b.id, email: b.email };
  const [team] = await db
    .insert(schema.teams)
    .values({ slug: 'northwind', name: 'Northwind', owner: a.id })
    .returning();
  const [row] = await db
    .insert(schema.projects)
    .values({ slug: 'invoices', name: 'Invoices', team: team.id })
    .returning();
  project = { id: row.id, name: row.name, teamName: team.name };
  await trace('staging', new Date('2026-10-30T00:00:00Z'));
  await trace('production', new Date('2026-10-30T00:00:00Z'));
});

describe('requestPurge', () => {
  test('emails a code for purging the environment to whoever asked', async () => {
    const { id, email, dateCodeExpires } = await request();

    expect(email).toBe(admin.email);
    expect(dateCodeExpires).toEqual(later(CODE_TTL_MS));
    expect(sendCode).toHaveBeenCalledWith({
      email: admin.email,
      code: expect.stringMatching(/^\d{6}$/),
      environment: 'staging',
      projectName: 'Invoices',
      teamName: 'Northwind'
    });
    const row = await purgeRow(id);
    expect(row).toMatchObject({
      project: project.id,
      environment: 'staging',
      requestedBy: admin.id,
      requestedByEmail: admin.email,
      dateConfirmed: null
    });
    // Only its hash is kept.
    expect(row.codeHash).not.toContain(lastCode());
  });

  test("refuses an environment the project hasn't got", async () => {
    await expect(request('preview')).rejects.toMatchObject({
      status: 404,
      message: 'This project has no environment called preview'
    });
    expect(sendCode).not.toHaveBeenCalled();
  });

  test('refuses an environment already being purged', async () => {
    const { id } = await request();
    await confirm(id, lastCode());

    await expect(request()).rejects.toMatchObject({ status: 409 });
    expect(sendCode).toHaveBeenCalledTimes(1);
  });

  test('allows only so many codes a person, whichever environment', async () => {
    await request('staging');
    await request('production');
    await request('staging');
    await expect(request('staging')).rejects.toMatchObject({ status: 429 });
    // Someone else has their own.
    await expect(request('staging', otherAdmin)).resolves.toBeTruthy();
    // And ten minutes on, there's room again.
    await expect(
      request('staging', admin, later(11 * MINUTE))
    ).resolves.toBeTruthy();
  });

  test("doesn't count a code that couldn't be sent", async () => {
    sendCode.mockRejectedValue(new Error('Provider down'));
    for (let i = 0; i < 4; i++) {
      await expect(request()).rejects.toThrow('Provider down');
    }
    expect(await db.select().from(schema.environmentPurges)).toEqual([]);

    sendCode.mockResolvedValue(undefined);
    await expect(request()).resolves.toBeTruthy();
  });
});

describe('confirmPurge', () => {
  test('starts the purge, covering what was received until now', async () => {
    const { id } = await request();
    const confirmedAt = later(2 * MINUTE);

    expect(await confirm(id, lastCode(), confirmedAt)).toEqual({
      id,
      environment: 'staging',
      requestedByEmail: admin.email,
      dateConfirmed: confirmedAt,
      dateCompleted: null,
      tracesDeleted: 0,
      recordsDeleted: 0
    });
  });

  test("refuses a code that isn't right, and gives up after a few", async () => {
    const { id } = await request();
    const code = lastCode();
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await expect(confirm(id, wrong(code))).rejects.toMatchObject({
        status: 400,
        message: "That code isn't right. Check it and try again."
      });
    }
    await expect(confirm(id, code)).rejects.toMatchObject({
      message: 'That code has expired. Request a new one.'
    });
    expect((await purgeRow(id)).dateConfirmed).toBeNull();
  });

  test('refuses a code once it has run out', async () => {
    const { id } = await request();
    await expect(
      confirm(id, lastCode(), later(CODE_TTL_MS + 1))
    ).rejects.toMatchObject({
      message: 'That code has expired. Request a new one.'
    });
  });

  test('is good once', async () => {
    const { id } = await request();
    const code = lastCode();
    await confirm(id, code);
    await expect(confirm(id, code)).rejects.toMatchObject({ status: 400 });
  });

  test('is good only to whoever asked for it, on their project', async () => {
    const { id } = await request();
    const code = lastCode();
    await expect(confirm(id, code, NOW, otherAdmin.id)).rejects.toMatchObject({
      status: 400
    });
    await expect(
      service.confirmPurge(
        {
          projectId: crypto.randomUUID(),
          purgeId: id,
          requesterId: admin.id,
          code
        },
        NOW
      )
    ).rejects.toMatchObject({ status: 400 });
    expect((await purgeRow(id)).dateConfirmed).toBeNull();
  });

  test('refuses a second purge of an environment already being purged', async () => {
    const first = await request();
    const firstCode = lastCode();
    const second = await request('staging', otherAdmin);
    const secondCode = lastCode();

    await confirm(first.id, firstCode);
    await expect(
      confirm(second.id, secondCode, NOW, otherAdmin.id)
    ).rejects.toMatchObject({
      status: 409,
      message:
        'This environment is already being purged. Wait for that to finish.'
    });
    expect((await purgeRow(second.id)).dateConfirmed).toBeNull();
  });
});

describe('runDue', () => {
  async function confirmed(environment = 'staging', at = NOW) {
    const { id } = await request(environment, admin, at);
    await confirm(id, lastCode(), at);
    return id;
  }

  test('purges what was received until it was confirmed, and records how much', async () => {
    const id = await confirmed();
    // Received after: kept.
    const after = await trace('staging', later(MINUTE));

    expect(await service.runDue(() => NOW)).toBe(1);

    const row = await purgeRow(id);
    expect(row).toMatchObject({
      tracesDeleted: 1,
      recordsDeleted: 0,
      dateCompleted: NOW,
      leaseUntil: null,
      lastError: null
    });
    const left = await db
      .select({ id: schema.traces.id, environment: schema.traces.environment })
      .from(schema.traces);
    expect(left.map((t) => t.environment).sort()).toEqual([
      'production',
      'staging'
    ]);
    expect(left.find((t) => t.environment === 'staging')!.id).toBe(after);

    // Done: nothing more to do.
    expect(await service.runDue(() => NOW)).toBe(0);
  });

  test('leaves a purge it ran out of time on for the next tick, adding up its counts', async () => {
    const run = vi
      .fn<Run>()
      .mockResolvedValueOnce({ traces: 500, records: 40, done: false })
      .mockResolvedValueOnce({ traces: 20, records: 2, done: true });
    service = createEnvironmentPurges({ db, sendCode, run });
    const id = await confirmed();

    expect(await service.runDue(() => NOW)).toBe(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][1]).toEqual({
      project: project.id,
      environment: 'staging',
      cutoff: NOW
    });
    // A turn's time is by the real clock, which the purge checks against.
    const until = run.mock.calls[0][2].getTime() - Date.now();
    expect(until).toBeGreaterThan(RUN_BUDGET_MS - MINUTE);
    expect(until).toBeLessThanOrEqual(RUN_BUDGET_MS);
    expect(await purgeRow(id)).toMatchObject({
      tracesDeleted: 500,
      recordsDeleted: 40,
      dateCompleted: null,
      leaseUntil: null
    });

    expect(await service.runDue(() => NOW)).toBe(1);
    expect(await purgeRow(id)).toMatchObject({
      tracesDeleted: 520,
      recordsDeleted: 42,
      dateCompleted: NOW
    });
  });

  test('retries a purge that failed, a while later', async () => {
    const run = vi
      .fn<Run>()
      .mockRejectedValueOnce(
        new schema.EnvironmentPurgeError(
          { traces: 7, records: 3, done: false },
          { cause: new Error('Connection reset') }
        )
      )
      .mockResolvedValueOnce({ traces: 1, records: 0, done: true });
    service = createEnvironmentPurges({ db, sendCode, run });
    const id = await confirmed();

    expect(await service.runDue(() => NOW)).toBe(0);
    // What it deleted before failing still counts.
    expect(await purgeRow(id)).toMatchObject({
      lastError: 'Connection reset',
      leaseUntil: later(MINUTE),
      dateCompleted: null,
      tracesDeleted: 7,
      recordsDeleted: 3
    });

    expect(await service.runDue(() => later(30_000))).toBe(0);
    expect(run).toHaveBeenCalledTimes(1);

    expect(await service.runDue(() => later(MINUTE))).toBe(1);
    expect(await purgeRow(id)).toMatchObject({
      lastError: null,
      dateCompleted: later(MINUTE),
      tracesDeleted: 8,
      recordsDeleted: 3
    });
  });

  test('leaves a purge another task has claimed until its lease runs out', async () => {
    const run = vi
      .fn<Run>()
      .mockResolvedValue({ traces: 0, records: 0, done: true });
    service = createEnvironmentPurges({ db, sendCode, run });
    const id = await confirmed();
    await db
      .update(schema.environmentPurges)
      .set({ leaseUntil: later(LEASE_MS) })
      .where(eq(schema.environmentPurges.id, id));

    expect(await service.runDue(() => NOW)).toBe(0);
    expect(run).not.toHaveBeenCalled();
    expect(await service.runDue(() => later(LEASE_MS))).toBe(1);
  });

  test('never runs a purge that was asked for but not confirmed', async () => {
    const run = vi.fn<Run>();
    service = createEnvironmentPurges({ db, sendCode, run });
    await request();

    expect(await service.runDue(() => NOW)).toBe(0);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('overview', () => {
  test('lists the environments there are to purge and the purges confirmed, newest first', async () => {
    await request('production');
    const { id: older } = await request('staging');
    await confirm(older, lastCode());
    const { id: newer } = await request('production', otherAdmin);
    await confirm(newer, lastCode(), later(MINUTE), otherAdmin.id);

    const { environments, purges } = await service.overview(project.id);
    expect(environments).toEqual(['production', 'staging']);
    expect(
      purges.map((p) => [p.id, p.environment, p.requestedByEmail])
    ).toEqual([
      [newer, 'production', otherAdmin.email],
      [older, 'staging', admin.email]
    ]);
  });

  test('previews how many traces a purge would delete', async () => {
    await trace('staging', NOW);
    expect(await service.preview(project.id, 'staging')).toEqual({
      traces: 2,
      capped: false
    });
  });
});

describe('sweepUnconfirmed', () => {
  test('clears out codes never used, once a day old, and keeps every purge', async () => {
    const { id: unused } = await request('staging');
    const { id: used } = await request('production');
    await confirm(used, lastCode());

    expect(await service.sweepUnconfirmed(later(23 * 60 * MINUTE))).toBe(0);
    expect(await service.sweepUnconfirmed(later(25 * 60 * MINUTE))).toBe(1);
    expect(await purgeRow(unused)).toBeUndefined();
    expect(await purgeRow(used)).toBeDefined();
  });
});
