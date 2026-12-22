import { beforeEach, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { seedProject } = await import('@/test/seed');
const { createKeyService } = await import('./keys');

const cached = new Map<string, unknown>();
const { createApiKey, getProjectApiKeys, getProjectByApiKey, revokeApiKey } =
  createKeyService(db, {
    get: async (id) => cached.get(id) ?? null,
    set: async (id, value) => void cached.set(id, value),
    del: async (id) => void cached.delete(id)
  });

const lastUsed = async (id: string) =>
  (await db.select().from(schema.apiKeys).where(eq(schema.apiKeys.id, id)))[0]
    .lastUsed;

beforeEach(() => cached.clear());

describe('a key', () => {
  test.each([
    ['live', false],
    ['sandbox', true]
  ])('%s: finds its project and team', async (prefix, sandbox) => {
    const project = await seedProject();
    const key = await createApiKey(project.id, 'CI', sandbox);
    expect(key.raw).toMatch(
      new RegExp(`^${prefix}_[0-9a-f]{16}\\.[0-9a-f]{64}$`)
    );
    expect(await getProjectByApiKey(key.raw)).toMatchObject({
      project: { id: project.id },
      team: { id: project.team },
      sandbox
    });
  });

  test('is stored only as a hash, and never listed', async () => {
    const project = await seedProject();
    const { id, raw } = await createApiKey(project.id, 'CI', false);
    const secret = raw.split('.')[1];

    const stored = await db.select().from(schema.apiKeys);
    expect(JSON.stringify(stored)).not.toContain(secret);
    const listed = await getProjectApiKeys(project.id);
    expect(listed).toMatchObject([{ id, name: 'CI', sandbox: false }]);
    expect(listed[0]).not.toHaveProperty('keySecret');
  });

  test('is refused with the wrong secret, an unknown id or no format', async () => {
    const project = await seedProject();
    const { id, raw } = await createApiKey(project.id, 'CI', false);
    const [keyId] = raw.split('.');

    expect(await getProjectByApiKey(`${keyId}.${'0'.repeat(64)}`)).toBeNull();
    expect(
      await getProjectByApiKey(`live_0000000000000000.${'0'.repeat(64)}`)
    ).toBeNull();
    expect(await getProjectByApiKey('not-a-valid-key')).toBeNull();
    // Nor does a refusal count as a use, or get cached.
    expect(await lastUsed(id)).toBeNull();
    expect(cached.size).toBe(0);
  });

  test('is refused with the wrong secret once cached, too', async () => {
    const { raw } = await createApiKey((await seedProject()).id, 'CI', false);
    await getProjectByApiKey(raw);
    const [keyId] = raw.split('.');
    expect(await getProjectByApiKey(`${keyId}.${'0'.repeat(64)}`)).toBeNull();
    expect(await getProjectByApiKey(raw)).not.toBeNull();
  });

  test('is looked up again when cached without its hash', async () => {
    const { raw } = await createApiKey((await seedProject()).id, 'CI', false);
    const found = await getProjectByApiKey(raw);
    const [keyId] = raw.replace('live_', '').split('.');
    cached.set(keyId, found);
    expect(await getProjectByApiKey(`live_${keyId}.wrong`)).toBeNull();
    expect(await getProjectByApiKey(raw)).toEqual(found);
  });

  test('records when it was last used', async () => {
    const { id, raw } = await createApiKey(
      (await seedProject()).id,
      'CI',
      false
    );
    await getProjectByApiKey(raw);
    // Not awaited by the service, so as not to hold up the request.
    await vi.waitFor(async () => expect(await lastUsed(id)).not.toBeNull());
  });

  test('is answered from the cache once found', async () => {
    const { id, raw } = await createApiKey(
      (await seedProject()).id,
      'CI',
      false
    );
    const first = await getProjectByApiKey(raw);
    await db.delete(schema.apiKeys).where(eq(schema.apiKeys.id, id));
    expect(await getProjectByApiKey(raw)).toEqual(first);
  });
});

describe('revoking a key', () => {
  test('stops it working at once, cached or not', async () => {
    const project = await seedProject();
    const { id, raw } = await createApiKey(project.id, 'CI', false);
    await getProjectByApiKey(raw);
    expect((await revokeApiKey(id, project.id))?.id).toBe(id);
    expect(await getProjectByApiKey(raw)).toBeNull();
  });

  test("leaves another project's alone", async () => {
    const project = await seedProject();
    const { id, raw } = await createApiKey(project.id, 'CI', false);
    expect(await revokeApiKey(id, (await seedProject()).id)).toBeNull();
    expect(await getProjectByApiKey(raw)).not.toBeNull();
  });
});

test('a project has up to five live keys and five sandbox ones', async () => {
  const { id: project } = await seedProject();
  for (let i = 0; i < 5; i++) {
    await createApiKey(project, `Live ${i}`, false);
  }
  await expect(createApiKey(project, 'One more', false)).rejects.toThrow(
    'live API key limit of 5 reached'
  );
  for (let i = 0; i < 5; i++) {
    await createApiKey(project, `Sandbox ${i}`, true);
  }
  await expect(createApiKey(project, 'One more', true)).rejects.toThrow(
    'sandbox API key limit of 5 reached'
  );
  expect(await getProjectApiKeys(project)).toHaveLength(10);
});
