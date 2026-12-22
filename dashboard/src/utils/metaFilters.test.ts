import { describe, expect, it } from 'vitest';

import {
  appendMetaFilters,
  countMetaFilters,
  groupMetaFilters,
  parseMetaFilters
} from './metaFilters';

describe('parseMetaFilters', () => {
  it('splits on the first colon, so values may contain them', () => {
    expect(parseMetaFilters(['customer:ACME', 'url:https://x'])).toEqual([
      { key: 'customer', value: 'ACME' },
      { key: 'url', value: 'https://x' }
    ]);
  });

  it('drops anything without a key', () => {
    expect(parseMetaFilters([':ACME', 'nocolon'])).toEqual([]);
  });
});

describe('groupMetaFilters', () => {
  it("gathers each key's values, in the order the keys came", () => {
    expect(
      groupMetaFilters(
        parseMetaFilters([
          'country:AU',
          'customer:ACME',
          'country:NZ',
          'country:AU'
        ])
      )
    ).toEqual([
      { key: 'country', values: ['AU', 'NZ'] },
      { key: 'customer', values: ['ACME'] }
    ]);
  });
});

describe('countMetaFilters', () => {
  it('counts each distinct value of each key', () => {
    expect(
      countMetaFilters(
        parseMetaFilters(['country:AU', 'country:NZ', 'country:AU', 'plan:x'])
      )
    ).toBe(3);
  });
});

describe('appendMetaFilters', () => {
  it('sends each filter, and match only when it is any', () => {
    const all = new URLSearchParams();
    appendMetaFilters(all, ['country:AU', 'country:NZ'], 'all');
    expect(all.toString()).toBe('filter=country%3AAU&filter=country%3ANZ');

    const any = new URLSearchParams();
    appendMetaFilters(any, ['country:AU', 'customer:ACME'], 'any');
    expect(any.getAll('filter')).toEqual(['country:AU', 'customer:ACME']);
    expect(any.get('match')).toBe('any');
  });

  it('sends no match without filters for it to combine', () => {
    const params = new URLSearchParams();
    appendMetaFilters(params, [], 'any');
    expect(params.toString()).toBe('');
  });
});
