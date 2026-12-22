// Against PGlite with the real migrations.
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const {
  createPortalApiKey,
  findPortalByApiKey,
  KEYS_PER_PORTAL,
  listPortalApiKeys,
  parsePortalApiKey,
  revokePortalApiKey
} = await import('./portalApiKeys');
const { deletePortal } = await import('./portals');

let owner: string;
let seq = 0;

beforeAll(async () => {
  [{ id: owner }] = await db
    .insert(schema.users)
    .values({ email: 'owner@northwind.com', firstName: 'Ada', lastName: 'L' })
    .returning({ id: schema.users.id });
});

async function seedPortal() {
  seq += 1;
  const [team] = await db
    .insert(schema.teams)
    .values({ slug: `team-${seq}`, name: `Team ${seq}`, owner })
    .returning();
  const [portal] = await db
    .insert(schema.portals)
    .values({ team: team.id, name: 'Acme', slug: 'acme' })
    .returning();
  return { team, portal };
}

const make = (portalId: string, name = 'Client site') =>
  createPortalApiKey({ portalId, name, createdBy: owner });

describe('portal API keys', () => {
  test('are shown whole once, and kept only as a hash', async () => {
    const { portal } = await seedPortal();
    const key = await make(portal.id);

    expect(key.raw).toMatch(/^portal_[0-9a-f]{16}\.[0-9a-f]{64}$/);
    expect(key).toMatchObject({ name: 'Client site', createdByName: 'Ada L' });
    const [stored] = await db
      .select()
      .from(schema.portalApiKeys)
      .where(eq(schema.portalApiKeys.id, key.id));
    expect(key.raw).not.toContain(stored.keySecret);

    const listed = await listPortalApiKeys(portal.id);
    expect(listed).toEqual([
      {
        id: key.id,
        name: 'Client site',
        dateCreated: key.dateCreated,
        lastUsed: null,
        createdByName: 'Ada L'
      }
    ]);
  });

  test('reach their own portal, and note when they were last used', async () => {
    const { team, portal } = await seedPortal();
    const key = await make(portal.id);

    const found = await findPortalByApiKey(key.raw);
    expect(found).toMatchObject({
      portal: { id: portal.id },
      team: { id: team.id },
      key: { id: key.id, name: 'Client site' }
    });
    await vi.waitFor(async () => {
      const [{ lastUsed }] = await listPortalApiKeys(portal.id);
      expect(lastUsed).not.toBeNull();
    });
  });

  test("don't reach anything once revoked, or with the wrong secret", async () => {
    const { portal } = await seedPortal();
    const key = await make(portal.id);
    const { keyId } = parsePortalApiKey(key.raw)!;

    expect(await findPortalByApiKey(`portal_${keyId}.wrong`)).toBeNull();
    expect(await revokePortalApiKey(portal.id, key.id)).toBe(true);
    expect(await findPortalByApiKey(key.raw)).toBeNull();
    // Already gone.
    expect(await revokePortalApiKey(portal.id, key.id)).toBe(false);
  });

  test("can't be revoked through another portal", async () => {
    const a = await seedPortal();
    const b = await seedPortal();
    const key = await make(a.portal.id);
    expect(await revokePortalApiKey(b.portal.id, key.id)).toBe(false);
    expect(await findPortalByApiKey(key.raw)).not.toBeNull();
  });

  test(`are at most ${KEYS_PER_PORTAL} to a portal`, async () => {
    const { portal } = await seedPortal();
    for (let i = 0; i < KEYS_PER_PORTAL; i++) {
      await make(portal.id, `Key ${i}`);
    }
    await expect(make(portal.id)).rejects.toThrow(
      `at most ${KEYS_PER_PORTAL} API keys`
    );
  });

  test('keep their portal from being deleted until revoked', async () => {
    const { team, portal } = await seedPortal();
    const key = await make(portal.id);
    await expect(deletePortal(portal.id, team)).rejects.toThrow(
      "Revoke this portal's API keys"
    );
    await revokePortalApiKey(portal.id, key.id);
    await deletePortal(portal.id, team);
    expect(
      await db
        .select()
        .from(schema.portals)
        .where(eq(schema.portals.id, portal.id))
    ).toEqual([]);
  });
});

describe('parsePortalApiKey', () => {
  test.each([
    ['live_abc.def', 'a project key'],
    ['portal_abc', 'no secret'],
    ['portal_.def', 'no id'],
    ['portal_abc.', 'an empty secret'],
    ['', 'nothing']
  ])('refuses %j (%s)', (raw) => {
    expect(parsePortalApiKey(raw)).toBeNull();
  });

  test('splits a key into its id and secret', () => {
    expect(parsePortalApiKey('portal_abc.def')).toEqual({
      keyId: 'abc',
      secret: 'def'
    });
  });
});
