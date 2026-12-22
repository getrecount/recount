// What a team's row gives it is tested in db/src/entitlements.test.ts.
import { afterEach, describe, expect, test, vi } from 'vitest';
import * as schema from 'db';
import { entitlementsFor } from '@/test/entitlementsFor';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const { setPlugins } = await import('@/plugins');
const { seedTeam } = await import('@/test/seed');
const { requireFeature } = await import('./entitlements');

async function teamWith(level: 'none' | 'most') {
  const { id } = await seedTeam();
  await schema.setTeamEntitlements(db as never, id, entitlementsFor(level));
  return id;
}

afterEach(() => setPlugins([]));

describe('requireFeature', () => {
  test('lets a team with the feature through, or with no limits set', async () => {
    await requireFeature(await teamWith('most'), 'reports');
    await requireFeature((await seedTeam()).id, 'reports');
  });

  test("throws Forbidden, saying the team doesn't have it", async () => {
    await expect(
      requireFeature(await teamWith('none'), 'reports')
    ).rejects.toMatchObject({
      name: 'Forbidden',
      message: "Your team doesn't have reports."
    });
  });

  test("says it in a plugin's words, where it has some", async () => {
    setPlugins([
      { name: 'test', messages: { featureUnavailable: (f) => `No ${f} here` } }
    ]);
    await expect(
      requireFeature(await teamWith('none'), 'reports')
    ).rejects.toMatchObject({ message: 'No reports here' });
  });
});
