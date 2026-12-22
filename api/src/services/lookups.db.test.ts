// Against PGlite with the real migrations. Recount only signs fetch requests,
// so what it signs is checked here.
import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as schema from 'db';

vi.mock('./database', async () =>
  (await import('@/test/database')).mockDatabase()
);

const { default: db } = await import('./database');
const {
  createLookup,
  deleteLookup,
  ENVIRONMENT_URLS_PER_LOOKUP,
  listLookups,
  LOOKUPS_PER_PROJECT,
  lookupsForTrace,
  requestLookup,
  testLookup,
  updateLookup
} = await import('./lookups');
const { getTraceForLookup } = await import('./traces');

const FAR = new Date('2099-01-01T00:00:00Z');
const viewer = { id: '', email: 'avery@example.com' };
let projectId: string;
let otherProjectId: string;

const fetchLookup = {
  kind: 'fetch' as const,
  label: 'View order',
  metadataKey: 'Order ID',
  otherKeys: [] as string[],
  url: 'https://api.example.com/recount/orders/{value}',
  portalVisible: false,
  environmentUrls: []
};
const linkLookup = {
  kind: 'link' as const,
  label: 'Open in CRM',
  metadataKey: 'Client',
  otherKeys: [] as string[],
  url: 'http://crm.internal/accounts/{value}',
  portalVisible: true,
  environmentUrls: []
};

async function trace(
  metadata: Record<string, unknown> | null,
  opts: {
    project?: string;
    environment?: string | null;
    dateCreated?: Date;
    dateExpires?: Date;
  } = {}
) {
  const [row] = await db
    .insert(schema.traces)
    .values({
      project: opts.project ?? projectId,
      name: 'Order review',
      environment:
        opts.environment === undefined ? 'production' : opts.environment,
      metadata,
      dateCreated: opts.dateCreated ?? new Date(),
      dateExpires: opts.dateExpires ?? FAR
    })
    .returning();
  return row;
}

// What a request's token says.
function claimsOf(request: { token: string } | null | undefined) {
  return JSON.parse(
    Buffer.from(request!.token.split('.')[1], 'base64url').toString()
  );
}

beforeEach(async () => {
  await db.delete(schema.projectLookupUrls);
  await db.delete(schema.projectLookups);
  await db.delete(schema.traces);
  await db.delete(schema.projects);
  await db.delete(schema.teams);
  await db.delete(schema.users);
  const [user] = await db
    .insert(schema.users)
    .values({ email: viewer.email, firstName: 'Avery', lastName: 'Admin' })
    .returning();
  viewer.id = user.id;
  const [team] = await db
    .insert(schema.teams)
    .values({ slug: 'northwind', name: 'Northwind', owner: user.id })
    .returning();
  const [project, other] = await db
    .insert(schema.projects)
    .values([
      { slug: 'shop', name: 'Shop', team: team.id },
      { slug: 'other', name: 'Other', team: team.id }
    ])
    .returning();
  projectId = project.id;
  otherProjectId = other.id;
});

describe('saving lookups', () => {
  test('lists what was made, project by project', async () => {
    const order = await createLookup(projectId, fetchLookup, viewer.id);
    const crm = await createLookup(projectId, linkLookup, viewer.id);
    await createLookup(otherProjectId, fetchLookup, viewer.id);

    expect(order).toMatchObject(fetchLookup);
    expect((await listLookups(projectId)).map((l) => l.id).sort()).toEqual(
      [order.id, crm.id].sort()
    );
  });

  test.each([
    ['http', 'http://api.example.com/x', 'Use an https:// URL'],
    ['http on a private network', 'http://10.0.0.5/x', 'Use an https:// URL'],
    [
      'a username and password',
      'https://me:secret@api.example.com/x',
      'Leave the username and password out of the URL. Recount sends a token with each request instead.'
    ],
    ['anything but the web', 'ftp://api.example.com/x', 'Use an https:// URL']
  ])('refuses a fetch lookup to %s', async (_name, url, message) => {
    await expect(
      createLookup(projectId, { ...fetchLookup, url }, viewer.id)
    ).rejects.toMatchObject({ name: 'BadRequest', message });
  });

  // The viewer's browser sends it, so it can reach what they can.
  test.each([
    ['a private network', 'https://10.0.0.5/x'],
    ['a VPN', 'https://orders.corp.internal/x'],
    ["the viewer's own machine over http", 'http://localhost:4000/x'],
    ['loopback over http', 'http://127.0.0.1:4000/x']
  ])('takes a fetch lookup to %s', async (_name, url) => {
    const lookup = await createLookup(
      projectId,
      { ...fetchLookup, url },
      viewer.id
    );
    expect(lookup.url).toBe(url);
  });

  test('needs a link to say where the value goes', async () => {
    await expect(
      createLookup(
        projectId,
        { ...linkLookup, url: 'https://crm.example.com/accounts' },
        viewer.id
      )
    ).rejects.toMatchObject({
      name: 'BadRequest',
      message: 'Put {value} in the URL where the value goes'
    });
    await expect(
      createLookup(
        projectId,
        { ...linkLookup, url: 'javascript:alert("{value}")' },
        viewer.id
      )
    ).rejects.toMatchObject({ name: 'BadRequest' });
  });

  test("never lets a trace's values choose the domain", async () => {
    for (const lookup of [fetchLookup, linkLookup]) {
      for (const url of [
        'https://{value}.example.com/x',
        'https://{Region}.example.com/x/{value}'
      ]) {
        await expect(
          createLookup(
            projectId,
            { ...lookup, otherKeys: ['Region'], url },
            viewer.id
          )
        ).rejects.toMatchObject({
          name: 'BadRequest',
          message: "Put the values in the URL's path or query, not its domain"
        });
      }
    }
  });

  test('checks the URL again when the keys it can put in it change', async () => {
    const lookup = await createLookup(
      projectId,
      { ...fetchLookup, url: 'https://{Region}.example.com/x' },
      viewer.id
    );
    // {Region} wasn't one of its keys, so it was only text.
    await expect(
      updateLookup(projectId, lookup.id, { otherKeys: ['Region'] })
    ).rejects.toMatchObject({
      name: 'BadRequest',
      message: "Put the values in the URL's path or query, not its domain"
    });
  });

  test('checks the keys it sends when either changes', async () => {
    const lookup = await createLookup(
      projectId,
      { ...fetchLookup, otherKeys: ['Customer code'] },
      viewer.id
    );
    await expect(
      updateLookup(projectId, lookup.id, { metadataKey: 'Customer code' })
    ).rejects.toMatchObject({
      name: 'BadRequest',
      message: 'Customer code is sent more than once'
    });
    expect(
      await updateLookup(projectId, lookup.id, {
        otherKeys: ['Customer code', 'Region']
      })
    ).toMatchObject({ otherKeys: ['Customer code', 'Region'] });
  });

  test.each([
    ['its own key', ['Order ID'], 'Order ID is sent more than once'],
    ['one twice', ['Customer', 'Customer'], 'Customer is sent more than once'],
    [
      'more than a trace has',
      Array.from({ length: 10 }, (_, i) => `Key ${i}`),
      'A lookup can send at most 9 other keys'
    ]
  ])('refuses other keys with %s', async (_name, otherKeys, message) => {
    await expect(
      createLookup(projectId, { ...fetchLookup, otherKeys }, viewer.id)
    ).rejects.toMatchObject({ name: 'BadRequest', message });
  });

  test('lets a link put any of its keys in its URL', async () => {
    const lookup = await createLookup(
      projectId,
      {
        ...linkLookup,
        otherKeys: ['Account'],
        url: 'https://crm.example.com/accounts/{Account}'
      },
      viewer.id
    );
    expect(lookup.otherKeys).toEqual(['Account']);
  });

  test('may leave the value to the token for a fetch', async () => {
    const lookup = await createLookup(
      projectId,
      { ...fetchLookup, url: 'https://api.example.com/recount/lookup' },
      viewer.id
    );
    expect(lookup.url).toBe('https://api.example.com/recount/lookup');
  });

  test('gives a fetch lookup an audience for its tokens', async () => {
    const order = await createLookup(projectId, fetchLookup, viewer.id);
    const crm = await createLookup(projectId, linkLookup, viewer.id);
    expect(order.audience).toBe(`rlk_${order.id}`);
    expect(crm.audience).toBeNull();
    const listed = await listLookups(projectId);
    expect(listed.find((l) => l.id === order.id)?.audience).toBe(
      order.audience
    );
  });

  test('allows one lookup per metadata key', async () => {
    await createLookup(projectId, fetchLookup, viewer.id);
    await expect(
      createLookup(
        projectId,
        { ...linkLookup, metadataKey: fetchLookup.metadataKey },
        viewer.id
      )
    ).rejects.toMatchObject({
      name: 'Conflict',
      message: "There's already a lookup for Order ID"
    });
  });

  test(`allows ${LOOKUPS_PER_PROJECT} per project`, async () => {
    for (let i = 0; i < LOOKUPS_PER_PROJECT; i++) {
      await createLookup(
        projectId,
        { ...fetchLookup, metadataKey: `Key ${i}` },
        viewer.id
      );
    }
    await expect(
      createLookup(
        projectId,
        { ...fetchLookup, metadataKey: 'One more' },
        viewer.id
      )
    ).rejects.toMatchObject({ name: 'Conflict' });
    // Another project's are counted on their own.
    await createLookup(otherProjectId, fetchLookup, viewer.id);
  });

  test('changes only what it is given', async () => {
    const lookup = await createLookup(projectId, fetchLookup, viewer.id);
    const updated = await updateLookup(projectId, lookup.id, {
      label: 'Show order',
      portalVisible: true
    });
    expect(updated).toMatchObject({
      ...fetchLookup,
      label: 'Show order',
      portalVisible: true
    });
    expect(updated!.dateUpdated.getTime()).toBeGreaterThanOrEqual(
      lookup.dateUpdated.getTime()
    );
  });

  test('checks the address against the kind it becomes', async () => {
    const lookup = await createLookup(projectId, linkLookup, viewer.id);
    // Fine as a link, but a browser won't fetch plain http from Recount.
    await expect(
      updateLookup(projectId, lookup.id, { kind: 'fetch' })
    ).rejects.toMatchObject({
      name: 'BadRequest',
      message: 'Use an https:// URL'
    });
  });

  test('refuses a change to a key that already has a lookup', async () => {
    await createLookup(projectId, fetchLookup, viewer.id);
    const crm = await createLookup(projectId, linkLookup, viewer.id);
    await expect(
      updateLookup(projectId, crm.id, { metadataKey: fetchLookup.metadataKey })
    ).rejects.toMatchObject({ name: 'Conflict' });
  });

  test("leaves another project's lookups alone", async () => {
    const lookup = await createLookup(otherProjectId, fetchLookup, viewer.id);
    expect(await updateLookup(projectId, lookup.id, { label: 'X' })).toBeNull();
    expect(await deleteLookup(projectId, lookup.id)).toBe(false);
    expect(await listLookups(otherProjectId)).toHaveLength(1);
  });

  test('deletes', async () => {
    const lookup = await createLookup(projectId, fetchLookup, viewer.id);
    expect(await deleteLookup(projectId, lookup.id)).toBe(true);
    expect(await listLookups(projectId)).toEqual([]);
  });
});

describe('lookupsForTrace', () => {
  test("offers one for each of the trace's values with a lookup", async () => {
    const order = await createLookup(projectId, fetchLookup, viewer.id);
    const crm = await createLookup(projectId, linkLookup, viewer.id);
    await createLookup(
      projectId,
      { ...fetchLookup, metadataKey: 'Meter' },
      viewer.id
    );

    const lookups = await lookupsForTrace(
      projectId,
      {
        environment: 'production',
        metadata: {
          'Order ID': 'ord_123',
          Client: 'Acme & Co',
          Meter: '',
          State: 'VIC'
        }
      },
      { portal: false }
    );

    expect(lookups).toHaveLength(2);
    expect(lookups).toEqual(
      expect.arrayContaining([
        {
          id: order.id,
          kind: 'fetch',
          label: 'View order',
          metadataKey: 'Order ID',
          href: null
        },
        {
          id: crm.id,
          kind: 'link',
          label: 'Open in CRM',
          metadataKey: 'Client',
          href: 'http://crm.internal/accounts/Acme%20%26%20Co'
        }
      ])
    );
  });

  test('looks up numbers and booleans as text', async () => {
    await createLookup(
      projectId,
      { ...linkLookup, metadataKey: 'Account' },
      viewer.id
    );
    const [lookup] = await lookupsForTrace(
      projectId,
      { environment: 'production', metadata: { Account: 4821 } },
      { portal: false }
    );
    expect(lookup.href).toBe('http://crm.internal/accounts/4821');
  });

  test('offers a portal member only those shared with portals', async () => {
    await createLookup(projectId, fetchLookup, viewer.id);
    await createLookup(projectId, linkLookup, viewer.id);
    const lookups = await lookupsForTrace(
      projectId,
      {
        environment: 'production',
        metadata: { 'Order ID': 'ord_123', Client: 'Acme' }
      },
      { portal: true }
    );
    expect(lookups.map((l) => l.label)).toEqual(['Open in CRM']);
  });

  test('offers none for a trace without metadata', async () => {
    await createLookup(projectId, fetchLookup, viewer.id);
    expect(
      await lookupsForTrace(
        projectId,
        { environment: 'production', metadata: null },
        { portal: false }
      )
    ).toEqual([]);
  });
});

describe('requestLookup', () => {
  test("signs a request to its URL for the trace's value, with a token saying so", async () => {
    const lookup = await createLookup(projectId, fetchLookup, viewer.id);
    const row = await trace({ 'Order ID': 'order 1/23' });

    const request = await requestLookup({
      projectId,
      lookupId: lookup.id,
      trace: row,
      viewer,
      portal: false
    });

    expect(request?.url).toBe(
      'https://api.example.com/recount/orders/order%201%2F23'
    );
    expect(claimsOf(request)).toMatchObject({
      aud: lookup.audience,
      key: 'Order ID',
      value: 'order 1/23',
      values: { 'Order ID': 'order 1/23' },
      trace: {
        id: row.id,
        name: 'Order review',
        environment: 'production',
        dateCreated: row.dateCreated.toISOString()
      },
      viewer: { email: viewer.email, portal: false }
    });
  });

  test('signs nothing it has no lookup for', async () => {
    const order = await createLookup(projectId, fetchLookup, viewer.id);
    const crm = await createLookup(projectId, linkLookup, viewer.id);
    const other = await createLookup(otherProjectId, fetchLookup, viewer.id);
    const row = await trace({ Client: 'Acme' });
    const run = (lookupId: string, portal = false) =>
      requestLookup({ projectId, lookupId, trace: row, viewer, portal });

    // The trace has no Order ID.
    expect(await run(order.id)).toBeNull();
    // A link isn't fetched.
    expect(await run(crm.id)).toBeNull();
    // Another project's.
    expect(await run(other.id)).toBeNull();
  });

  test("signs nothing for a portal member that isn't shared with portals", async () => {
    const lookup = await createLookup(projectId, fetchLookup, viewer.id);
    const row = await trace({ 'Order ID': 'ord_123' });
    expect(
      await requestLookup({
        projectId,
        lookupId: lookup.id,
        trace: row,
        viewer,
        portal: true
      })
    ).toBeNull();

    await updateLookup(projectId, lookup.id, { portalVisible: true });
    const request = await requestLookup({
      projectId,
      lookupId: lookup.id,
      trace: row,
      viewer,
      portal: true
    });
    expect(claimsOf(request)).toMatchObject({ viewer: { portal: true } });
  });
});

describe('a lookup that sends other keys', () => {
  const orderForCustomer = {
    ...fetchLookup,
    otherKeys: ['Customer code'],
    url: 'https://api.example.com/customers/{Customer code}/orders/{value}?q={other}'
  };

  test('signs every value, and puts each in the URL by name', async () => {
    const lookup = await createLookup(projectId, orderForCustomer, viewer.id);
    const row = await trace({ 'Order ID': 'ord 1', 'Customer code': 'AC/ME' });

    const request = await requestLookup({
      projectId,
      lookupId: lookup.id,
      trace: row,
      viewer,
      portal: false
    });

    // Braces around anything that isn't one of its keys are left be.
    expect(request?.url).toBe(
      'https://api.example.com/customers/AC%2FME/orders/ord%201?q={other}'
    );
    expect(claimsOf(request)).toMatchObject({
      key: 'Order ID',
      value: 'ord 1',
      values: { 'Order ID': 'ord 1', 'Customer code': 'AC/ME' }
    });
  });

  test('puts the value of its own key in {value}, even beside a key named value', async () => {
    const lookup = await createLookup(
      projectId,
      {
        ...fetchLookup,
        otherKeys: ['value'],
        url: 'https://api.example.com/orders/{value}'
      },
      viewer.id
    );
    const request = await requestLookup({
      projectId,
      lookupId: lookup.id,
      trace: await trace({ 'Order ID': 'ord_1', value: 'other' }),
      viewer,
      portal: false
    });
    expect(request?.url).toBe('https://api.example.com/orders/ord_1');
  });

  test('keeps a key named __proto__ as a key', async () => {
    const lookup = await createLookup(
      projectId,
      { ...fetchLookup, otherKeys: ['__proto__'] },
      viewer.id
    );
    const request = await requestLookup({
      projectId,
      lookupId: lookup.id,
      trace: await trace(JSON.parse('{"Order ID": "ord_1", "__proto__": "x"}')),
      viewer,
      portal: false
    });
    expect(claimsOf(request).values).toEqual(
      JSON.parse('{"Order ID": "ord_1", "__proto__": "x"}')
    );
  });

  test("links with each of the trace's values", async () => {
    await createLookup(
      projectId,
      {
        ...linkLookup,
        otherKeys: ['Region'],
        url: 'https://crm.example.com/{Region}/accounts/{value}'
      },
      viewer.id
    );
    const [link] = await lookupsForTrace(
      projectId,
      { environment: null, metadata: { Client: 'Acme', Region: 'eu west' } },
      { portal: false }
    );
    expect(link.href).toBe('https://crm.example.com/eu%20west/accounts/Acme');
  });

  test('is only on traces with a value for each key', async () => {
    const lookup = await createLookup(projectId, orderForCustomer, viewer.id);
    const missing = await trace({ 'Order ID': 'ord_1', 'Customer code': ' ' });

    expect(
      await lookupsForTrace(projectId, missing, { portal: false })
    ).toEqual([]);
    expect(
      await requestLookup({
        projectId,
        lookupId: lookup.id,
        trace: missing,
        viewer,
        portal: false
      })
    ).toBeNull();
  });

  test('is tested on the latest trace with a value for each key', async () => {
    const lookup = await createLookup(projectId, orderForCustomer, viewer.id);
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    await trace(
      { 'Order ID': 'both', 'Customer code': 'ACME' },
      { dateCreated: ago(2) }
    );
    await trace({ 'Order ID': 'order only' }, { dateCreated: ago(1) });

    const tested = await testLookup({ projectId, lookupId: lookup.id, viewer });
    expect(claimsOf(tested?.request)).toMatchObject({ value: 'both' });
  });
});

describe('testLookup', () => {
  const DAY = 86_400_000;

  test("tries the project's latest trace with a value for the key", async () => {
    const lookup = await createLookup(projectId, fetchLookup, viewer.id);
    const now = Date.now();
    await trace(
      { 'Order ID': 'old' },
      { dateCreated: new Date(now - 2 * DAY) }
    );
    const latest = await trace(
      { 'Order ID': 'latest' },
      { dateCreated: new Date(now - DAY) }
    );
    // Newer, but nothing to look up with, gone, too old or not this project.
    await trace({ 'Order ID': '' });
    await trace({ 'Order ID': '   ' });
    await trace({ 'Order ID': null });
    await trace({ Client: 'Acme' });
    await trace(
      { 'Order ID': 'expired' },
      { dateExpires: new Date(now - DAY) }
    );
    await trace({ 'Order ID': 'other' }, { project: otherProjectId });

    const tested = await testLookup({ projectId, lookupId: lookup.id, viewer });

    expect(tested).toEqual({
      trace: {
        id: latest.id,
        name: 'Order review',
        dateCreated: latest.dateCreated
      },
      request: {
        url: 'https://api.example.com/recount/orders/latest',
        token: expect.any(String)
      }
    });
    expect(claimsOf(tested?.request)).toMatchObject({ value: 'latest' });
  });

  test('passes over traces from more than 30 days ago', async () => {
    const lookup = await createLookup(projectId, fetchLookup, viewer.id);
    await trace(
      { 'Order ID': 'ord_123' },
      { dateCreated: new Date(Date.now() - 31 * DAY) }
    );
    expect(
      await testLookup({ projectId, lookupId: lookup.id, viewer })
    ).toEqual({ trace: null, request: null });
  });

  test('tries the trace it is given', async () => {
    const lookup = await createLookup(projectId, fetchLookup, viewer.id);
    const chosen = await trace({ 'Order ID': 'chosen' });
    await trace({ 'Order ID': 'latest' });
    const tested = await testLookup({
      projectId,
      lookupId: lookup.id,
      traceId: chosen.id,
      viewer
    });
    expect(claimsOf(tested?.request)).toMatchObject({ value: 'chosen' });
  });

  test('is only for lookups that fetch', async () => {
    const lookup = await createLookup(projectId, linkLookup, viewer.id);
    await expect(
      testLookup({ projectId, lookupId: lookup.id, viewer })
    ).rejects.toMatchObject({ name: 'BadRequest' });
  });
});

describe('environment URLs', () => {
  const staging = {
    environment: 'staging',
    url: 'https://staging.example.com/recount/orders/{value}'
  };
  const development = {
    environment: 'development',
    url: 'https://dev.example.com/recount/orders/{value}'
  };
  const withStaging = { ...fetchLookup, environmentUrls: [staging] };

  test('are saved, each with an audience of its own', async () => {
    const lookup = await createLookup(
      projectId,
      { ...fetchLookup, environmentUrls: [staging, development] },
      viewer.id
    );
    expect(lookup.environmentUrls).toEqual([
      { ...development, id: expect.any(String), audience: expect.any(String) },
      { ...staging, id: expect.any(String), audience: expect.any(String) }
    ]);
    const audiences = [
      lookup.audience,
      ...lookup.environmentUrls.map((u) => u.audience)
    ];
    expect(new Set(audiences).size).toBe(3);
    expect(lookup.environmentUrls[0].audience).toBe(
      `rlk_${lookup.environmentUrls[0].id}`
    );
    expect((await listLookups(projectId))[0]).toEqual(lookup);
  });

  test('have no audience on a link', async () => {
    const lookup = await createLookup(
      projectId,
      {
        ...linkLookup,
        environmentUrls: [
          { environment: 'staging', url: 'http://crm.staging/{value}' }
        ]
      },
      viewer.id
    );
    expect(lookup.environmentUrls[0].audience).toBeNull();
  });

  test.each([
    [
      'plain http for a fetch',
      fetchLookup,
      { environment: 'staging', url: 'http://staging.example.com/{value}' },
      'staging: Use an https:// URL'
    ],
    [
      'a link without the value',
      linkLookup,
      { environment: 'staging', url: 'http://crm.staging/accounts' },
      'staging: Put {value} in the URL where the value goes'
    ]
  ])(
    'are checked as the lookup is: %s',
    async (_name, lookup, url, message) => {
      await expect(
        createLookup(
          projectId,
          { ...lookup, environmentUrls: [url] },
          viewer.id
        )
      ).rejects.toMatchObject({ name: 'BadRequest', message });
    }
  );

  test(`are one per environment, up to ${ENVIRONMENT_URLS_PER_LOOKUP}`, async () => {
    await expect(
      createLookup(
        projectId,
        { ...fetchLookup, environmentUrls: [staging, staging] },
        viewer.id
      )
    ).rejects.toMatchObject({
      message: "There's more than one URL for staging"
    });
    const many = Array.from(
      { length: ENVIRONMENT_URLS_PER_LOOKUP + 1 },
      (_, i) => ({
        ...staging,
        environment: `env-${i}`
      })
    );
    await expect(
      createLookup(
        projectId,
        { ...fetchLookup, environmentUrls: many },
        viewer.id
      )
    ).rejects.toMatchObject({ name: 'BadRequest' });
    expect(await listLookups(projectId)).toEqual([]);
  });

  test('keep their audience when their URL changes', async () => {
    const lookup = await createLookup(projectId, withStaging, viewer.id);
    const [before] = lookup.environmentUrls;
    const moved = 'https://staging-2.example.com/recount/orders/{value}';

    const updated = await updateLookup(projectId, lookup.id, {
      environmentUrls: [{ environment: 'staging', url: moved }, development]
    });

    expect(updated!.environmentUrls).toEqual([
      expect.objectContaining({ environment: 'development' }),
      { ...before, url: moved }
    ]);
  });

  test('are replaced only when given', async () => {
    const lookup = await createLookup(projectId, withStaging, viewer.id);
    const relabelled = await updateLookup(projectId, lookup.id, {
      label: 'Order'
    });
    expect(relabelled!.environmentUrls).toEqual(lookup.environmentUrls);

    const cleared = await updateLookup(projectId, lookup.id, {
      environmentUrls: []
    });
    expect(cleared!.environmentUrls).toEqual([]);
  });

  test('are checked again when the lookup becomes a link', async () => {
    const lookup = await createLookup(
      projectId,
      {
        ...fetchLookup,
        environmentUrls: [
          { environment: 'staging', url: 'https://staging.example.com/lookup' }
        ]
      },
      viewer.id
    );
    await expect(
      updateLookup(projectId, lookup.id, {
        kind: 'link',
        url: 'https://admin.example.com/{value}'
      })
    ).rejects.toMatchObject({
      message: 'staging: Put {value} in the URL where the value goes'
    });
  });

  test('go with their lookup', async () => {
    const lookup = await createLookup(projectId, withStaging, viewer.id);
    await deleteLookup(projectId, lookup.id);
    expect(await db.select().from(schema.projectLookupUrls)).toEqual([]);
  });

  test("open a link at the trace's environment's URL", async () => {
    await createLookup(
      projectId,
      {
        ...linkLookup,
        environmentUrls: [
          { environment: 'staging', url: 'http://crm.staging/{value}' }
        ]
      },
      viewer.id
    );
    const href = async (environment: string | null) =>
      (
        await lookupsForTrace(
          projectId,
          { environment, metadata: { Client: 'Acme' } },
          { portal: false }
        )
      )[0].href;
    expect(await href('staging')).toBe('http://crm.staging/Acme');
    expect(await href('production')).toBe('http://crm.internal/accounts/Acme');
    expect(await href(null)).toBe('http://crm.internal/accounts/Acme');
    // Environments are matched exactly.
    expect(await href('Staging')).toBe('http://crm.internal/accounts/Acme');
  });

  test("fetch from the trace's environment's URL, for its audience", async () => {
    const lookup = await createLookup(projectId, withStaging, viewer.id);
    const run = async (environment: string | null) => {
      const request = await requestLookup({
        projectId,
        lookupId: lookup.id,
        trace: await trace({ 'Order ID': 'ord_1' }, { environment }),
        viewer,
        portal: false
      });
      return { url: request?.url, aud: claimsOf(request).aud };
    };
    expect(await run('staging')).toEqual({
      url: 'https://staging.example.com/recount/orders/ord_1',
      aud: lookup.environmentUrls[0].audience
    });
    expect(await run('production')).toEqual({
      url: 'https://api.example.com/recount/orders/ord_1',
      aud: lookup.audience
    });
  });

  test('test each URL against the latest trace that uses it', async () => {
    const lookup = await createLookup(projectId, withStaging, viewer.id);
    const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const test = async (environment?: string) =>
      claimsOf(
        (
          await testLookup({
            projectId,
            lookupId: lookup.id,
            environment,
            viewer
          })
        )?.request
      );
    await trace(
      { 'Order ID': 'staging, older' },
      { environment: 'staging', dateCreated: ago(4) }
    );
    await trace(
      { 'Order ID': 'none' },
      { environment: null, dateCreated: ago(3) }
    );
    await trace(
      { 'Order ID': 'staging' },
      { environment: 'staging', dateCreated: ago(1) }
    );

    // The lookup's own URL is for traces from no environment, or any
    // other than staging.
    expect(await test()).toMatchObject({ aud: lookup.audience, value: 'none' });
    await trace(
      { 'Order ID': 'production' },
      { environment: 'production', dateCreated: ago(2) }
    );
    expect(await test()).toMatchObject({
      aud: lookup.audience,
      value: 'production'
    });

    expect(await test('staging')).toMatchObject({
      aud: lookup.environmentUrls[0].audience,
      value: 'staging'
    });
  });

  test('test only an environment the lookup has a URL for', async () => {
    const lookup = await createLookup(projectId, withStaging, viewer.id);
    await expect(
      testLookup({ projectId, lookupId: lookup.id, environment: 'qa', viewer })
    ).rejects.toMatchObject({
      name: 'BadRequest',
      message: 'The lookup has no URL for qa'
    });
  });
});

describe('getTraceForLookup', () => {
  test('keeps a portal member to what their portal shows', async () => {
    const shown = await trace({ Client: 'Acme', 'Order ID': 'a' });
    const hidden = await trace({ Client: 'Globex', 'Order ID': 'b' });
    const portalUser = { metadataFilter: { Client: 'Acme' } };

    expect(
      await getTraceForLookup(projectId, shown.id, false, portalUser)
    ).toMatchObject({
      id: shown.id,
      metadata: { Client: 'Acme', 'Order ID': 'a' }
    });
    expect(
      await getTraceForLookup(projectId, hidden.id, false, portalUser)
    ).toBeNull();
    expect(await getTraceForLookup(otherProjectId, shown.id)).toBeNull();
  });
});
