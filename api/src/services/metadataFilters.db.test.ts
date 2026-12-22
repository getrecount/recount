// Against PGlite: a mocked `sql` can't show whether the jsonb operators pick the
// right rows.
import { beforeAll, describe, expect, test } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';

import {
  hasMetadataFilters,
  metadataFilterCondition,
  parseMetadataFilters,
  pinnedFilterKeys,
  withoutFilterKey,
  type MetadataFilters
} from './metadataFilters';

const db = drizzle(new PGlite());

beforeAll(async () => {
  await db.execute(sql`create table runs (id text, metadata jsonb)`);
  await db.execute(sql`insert into runs values
    ('au-acme', '{"country":"AU","customer":"ACME"}'),
    ('nz-acme', '{"country":"NZ","customer":"ACME"}'),
    ('au-globex', '{"country":"AU","customer":"Globex"}'),
    ('uk-globex', '{"country":"UK","customer":"Globex"}'),
    ('none', null)`);
});

async function matching(filters: MetadataFilters | undefined) {
  const condition = metadataFilterCondition(sql`metadata`, filters);
  const { rows } = await db.execute<{ id: string }>(
    sql`select id from runs ${condition ? sql`where ${condition}` : sql``} order by id`
  );
  return rows.map((r) => r.id);
}

describe('metadataFilterCondition', () => {
  test('narrows nothing without filters', async () => {
    expect(await matching(undefined)).toHaveLength(5);
  });

  test("takes any of one key's values", async () => {
    expect(
      await matching(parseMetadataFilters(['country:AU', 'country:NZ']))
    ).toEqual(['au-acme', 'au-globex', 'nz-acme']);
  });

  test('holds runs to every key by default', async () => {
    expect(
      await matching(parseMetadataFilters(['country:AU', 'customer:Globex']))
    ).toEqual(['au-globex']);
  });

  test('takes runs matching any one key when asked', async () => {
    expect(
      await matching(
        parseMetadataFilters(['country:NZ', 'customer:Globex'], 'any')
      )
    ).toEqual(['au-globex', 'nz-acme', 'uk-globex']);
  });

  test("combines a key's values with the other keys", async () => {
    expect(
      await matching(
        parseMetadataFilters(['country:AU', 'country:UK', 'customer:Globex'])
      )
    ).toEqual(['au-globex', 'uk-globex']);
  });

  // Whatever it's ANDed with must still hold for every run `any` lets through.
  test('keeps an either-or to itself, inside whatever it is ANDed with', async () => {
    const condition = metadataFilterCondition(
      sql`metadata`,
      parseMetadataFilters(['country:NZ', 'customer:Globex'], 'any')
    );
    const { rows } = await db.execute<{ id: string }>(
      sql`select id from runs where metadata->>'customer' = 'Globex' and ${condition} order by id`
    );
    expect(rows.map((r) => r.id)).toEqual(['au-globex', 'uk-globex']);
  });

  test('filters on keys named like built-in properties', async () => {
    expect(
      await matching(parseMetadataFilters(['constructor:x', '__proto__:y']))
    ).toEqual([]);
  });

  // A value is a value - never SQL.
  test('treats values as plain text', async () => {
    expect(
      await matching(parseMetadataFilters(["country:AU' or '1'='1"]))
    ).toEqual([]);
  });
});

describe('parseMetadataFilters', () => {
  test('drops pairs without a key, keeps colons in values, and dedupes', () => {
    expect(
      parseMetadataFilters([
        'url:https://example.com',
        ':orphan',
        'nocolon',
        'url:https://example.com'
      ])
    ).toEqual({ values: { url: ['https://example.com'] }, match: 'all' });
  });

  // Request keys are data, not the object's inherited properties.
  test('takes keys named like built-in properties as plain keys', () => {
    const filters = parseMetadataFilters([
      'constructor:x',
      '__proto__:y',
      'toString:z'
    ]);
    expect(Object.entries(filters!.values)).toEqual([
      ['constructor', ['x']],
      ['__proto__', ['y']],
      ['toString', ['z']]
    ]);
    expect(Object.getPrototypeOf(filters!.values)).toBe(Object.prototype);
    expect(withoutFilterKey(filters, 'hasOwnProperty').values).toBeUndefined();
  });

  test('is undefined when nothing usable is left', () => {
    expect(parseMetadataFilters(['nocolon'], 'any')).toBeUndefined();
    expect(hasMetadataFilters(undefined)).toBe(false);
  });
});

describe('withoutFilterKey', () => {
  test('takes a key out, leaving the rest as they were', () => {
    expect(
      withoutFilterKey(
        parseMetadataFilters(
          ['environment:prod', 'country:AU', 'country:NZ'],
          'any'
        ),
        'environment'
      )
    ).toEqual({
      values: ['prod'],
      filters: { values: { country: ['AU', 'NZ'] }, match: 'any' }
    });
  });

  test('leaves no filters when it was the only key', () => {
    expect(
      withoutFilterKey(
        parseMetadataFilters(['environment:prod']),
        'environment'
      )
    ).toEqual({ values: ['prod'], filters: undefined });
  });
});

describe('pinnedFilterKeys', () => {
  test('pins keys held to a single value', () => {
    expect(
      pinnedFilterKeys(
        parseMetadataFilters(['customer:ACME', 'country:AU', 'country:NZ'])
      )
    ).toEqual(['customer']);
  });

  test('pins nothing when runs may match any of several keys', () => {
    expect(
      pinnedFilterKeys(
        parseMetadataFilters(['customer:ACME', 'country:AU'], 'any')
      )
    ).toEqual([]);
  });

  test('pins a lone key either way', () => {
    expect(
      pinnedFilterKeys(parseMetadataFilters(['customer:ACME'], 'any'))
    ).toEqual(['customer']);
  });
});
