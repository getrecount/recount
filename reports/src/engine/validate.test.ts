import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import { DEFAULT_TEMPLATES } from './defaults';
import type {
  GroupBy,
  ReportRecords,
  Series,
  TemplateDefinition
} from './definition';
import { definitionProblems } from './validate';

function withChart(
  series: Series[],
  // null: no grouping at all.
  groupBy: GroupBy | null = { time: 'day' }
): TemplateDefinition {
  return {
    scope: [],
    period: { kind: 'previous_month' },
    blocks: [
      {
        id: 'chart',
        type: 'chart',
        title: 'Runs by day',
        kind: 'bar',
        query: { series, groupBy: groupBy ?? undefined }
      }
    ]
  };
}

describe('definitionProblems', () => {
  it('passes every default template', () => {
    for (const template of DEFAULT_TEMPLATES) {
      assert.deepEqual(
        definitionProblems(template.definition),
        [],
        template.key
      );
    }
  });

  it('allows a chart of one count or duration and one rate', () => {
    for (const series of [
      [{ aggregate: 'count' }],
      [{ aggregate: 'error_rate' }],
      [{ aggregate: 'p95_duration' }, { aggregate: 'success_rate' }]
    ] as Series[][]) {
      assert.deepEqual(definitionProblems(withChart(series)), []);
    }
  });

  it('refuses a chart it would have to draw only part of', () => {
    assert.deepEqual(
      definitionProblems(
        withChart([{ aggregate: 'count' }, { aggregate: 'error_count' }])
      ),
      [
        'Chart "Runs by day" can show one count or duration and one rate, not two of either.'
      ]
    );
    assert.equal(
      definitionProblems(
        withChart([{ aggregate: 'error_rate' }, { aggregate: 'warn_rate' }])
      ).length,
      1
    );
    assert.deepEqual(
      definitionProblems(
        withChart([
          { aggregate: 'count' },
          { aggregate: 'error_rate' },
          { aggregate: 'p50_duration' }
        ])
      ),
      ['Chart "Runs by day" needs one or two series.']
    );
    assert.deepEqual(definitionProblems(withChart([])), [
      'Chart "Runs by day" needs one or two series.'
    ]);
  });

  it('refuses a chart with nothing to plot along', () => {
    assert.deepEqual(
      definitionProblems(withChart([{ aggregate: 'count' }], null)),
      [
        'Chart "Runs by day" needs a grouping: by day, week, month, workflow or environment.'
      ]
    );
  });
});

describe('records', () => {
  const records = (overrides: Partial<ReportRecords> = {}): ReportRecords => ({
    id: 'quotes',
    title: 'Plans quoted',
    view: {
      recordSet: 'set',
      columns: [{ field: 'plan_id' }],
      filters: [],
      sort: []
    },
    ...overrides
  });
  const definition = (
    blocks: TemplateDefinition['blocks'],
    recordsList: ReportRecords[] = [],
    includeTraces = false
  ): TemplateDefinition => ({
    scope: [],
    period: { kind: 'previous_month' },
    blocks,
    records: recordsList,
    includeTraces
  });
  const describing: TemplateDefinition['blocks'] = [
    { id: 'how', type: 'methodology' },
    { id: 'checks', type: 'data_integrity' }
  ];

  it('accepts records with the blocks that describe them', () => {
    assert.deepEqual(
      definitionProblems(definition(describing, [records()], true)),
      []
    );
  });

  it('needs a column to lead the CSV', () => {
    assert.deepEqual(
      definitionProblems(
        definition(describing, [
          records({
            view: { recordSet: 's', columns: [], filters: [], sort: [] }
          })
        ])
      ),
      ['Records "Plans quoted" needs at least one column.']
    );
  });

  it('needs records for methodology, data integrity and traces', () => {
    assert.deepEqual(definitionProblems(definition(describing, [], true)), [
      "The methodology block describes the report's records, so it needs some.",
      "The data integrity block describes the report's records, so it needs some.",
      'Including traces needs records to say which traces.'
    ]);
  });

  it('refuses duplicate IDs', () => {
    assert.deepEqual(
      definitionProblems(definition(describing, [records(), records()])),
      ['Every set of records needs its own ID.']
    );
  });
});
