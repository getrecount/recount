import { describe, expect, it } from 'vitest';

import { varyingMetadataKeys } from './varyingMetadata';

describe('varyingMetadataKeys', () => {
  it('leaves out keys every row shares the same value for', () => {
    expect(
      varyingMetadataKeys([
        { metadata: { job: 'reconcile', warehouse: 'SYD-01', batch: 1 } },
        { metadata: { job: 'reconcile', warehouse: 'SYD-01', batch: 2 } }
      ])
    ).toEqual(['batch']);
  });

  it('keeps a key only some rows have', () => {
    expect(
      varyingMetadataKeys([
        { metadata: { job: 'reconcile', retry: true } },
        { metadata: { job: 'reconcile' } },
        { metadata: null }
      ])
    ).toEqual(['job', 'retry']);
  });

  it('compares values, not object identity', () => {
    expect(
      varyingMetadataKeys([
        { metadata: { tags: ['a'] } },
        { metadata: { tags: ['a'] } }
      ])
    ).toEqual([]);
  });

  it('has nothing to show for a single row', () => {
    expect(varyingMetadataKeys([{ metadata: { job: 'x' } }])).toEqual([]);
  });
});
