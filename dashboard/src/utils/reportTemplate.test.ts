import { describe, it, expect } from 'vitest';

import { diffDefinitions, summarizeDiff } from './reportTemplate';
import type { Block, TemplateDefinition } from '@/types/report';

const cover: Block = { id: 'cover', type: 'cover', title: 'Monthly health' };
const summary: Block = { id: 'summary', type: 'summary', text: 'Hello' };
const attention: Block = { id: 'attention', type: 'needs_attention' };
const changes: Block = { id: 'changes', type: 'changes' };

const base: TemplateDefinition = {
  scope: [{ field: 'environment', op: 'is', value: 'Production' }],
  period: { kind: 'previous_month' },
  blocks: [cover, summary, attention, changes]
};

describe('diffDefinitions', () => {
  it('finds nothing between equal definitions', () => {
    const diff = diffDefinitions(base, structuredClone(base));
    expect(diff.period).toBeNull();
    expect(diff.scope).toEqual({ added: [], removed: [] });
    expect(diff.blocks.every((d) => d.change === 'same')).toBe(true);
    expect(summarizeDiff(diff)).toBe('No changes');
  });

  it('marks blocks added, removed and changed, with what changed', () => {
    const diff = diffDefinitions(base, {
      ...base,
      blocks: [
        { ...cover, title: 'Client health' },
        summary,
        changes,
        { id: 'text', type: 'text', markdown: 'Notes' }
      ]
    });
    expect(diff.blocks.map((d) => [d.item.id, d.change, d.fields])).toEqual([
      ['cover', 'changed', ['title']],
      ['summary', 'same', []],
      ['changes', 'same', []],
      ['text', 'added', []],
      ['attention', 'removed', []]
    ]);
    expect(summarizeDiff(diff)).toBe(
      '1 block added · 1 block removed · 1 block changed'
    );
  });

  it('reads a block that moved and changed as changed', () => {
    const diff = diffDefinitions(base, {
      ...base,
      blocks: [cover, { ...changes, title: 'What changed' }, summary, attention]
    });
    expect(diff.blocks[1]).toMatchObject({
      change: 'changed',
      fields: ['title']
    });
  });

  it('marks only the block that moved, not the ones it passed', () => {
    const diff = diffDefinitions(base, {
      ...base,
      blocks: [cover, changes, summary, attention]
    });
    expect(diff.blocks.map((d) => [d.item.id, d.change])).toEqual([
      ['cover', 'same'],
      ['changes', 'moved'],
      ['summary', 'same'],
      ['attention', 'same']
    ]);
  });

  it('reads period, scope, records and traces changes', () => {
    const records = {
      id: 'quotes',
      title: 'Quotes',
      view: {
        recordSet: '00000000-0000-4000-8000-000000000001',
        columns: [],
        filters: [],
        sort: []
      }
    } as unknown as NonNullable<TemplateDefinition['records']>[number];
    const diff = diffDefinitions(base, {
      ...base,
      period: { kind: 'last_n_days', days: 7 },
      scope: [{ field: 'name', op: 'contains', value: 'quote' }],
      records: [records],
      includeTraces: true
    });
    expect(diff.period).toEqual({
      from: { kind: 'previous_month' },
      to: { kind: 'last_n_days', days: 7 }
    });
    expect(diff.scope).toEqual({
      added: [{ field: 'name', op: 'contains', value: 'quote' }],
      removed: [{ field: 'environment', op: 'is', value: 'Production' }]
    });
    expect(summarizeDiff(diff)).toBe(
      'Period changed · Traces included changed · 1 records CSV added · Traces added'
    );
  });
});
