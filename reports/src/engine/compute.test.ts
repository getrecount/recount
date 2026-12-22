import assert from 'node:assert/strict';
import { describe, it } from 'vitest';

import {
  computeChanges,
  computeQuery,
  computeReport,
  fillTemplate,
  labelFor,
  summariseChanges,
  thresholdStatus,
  type BlockResult,
  type ChangeItem
} from './compute';
import type { TemplateDefinition } from './definition';
import { describeChange, relativeChange } from './format';
import type { PeriodData } from './metrics';
import { exception, rollup } from './fixtures';
import { resolvePeriod } from './periods';

const periods = resolvePeriod({ kind: 'previous_month' }, '2026-10-01');
// September 2026, compared with August 2026.

const current: PeriodData = {
  rollups: [
    rollup({
      date: '2026-09-01',
      name: 'invoice',
      durations: [100, 200, 300, 400],
      errorTraces: 2
    }),
    rollup({ date: '2026-09-15', name: 'invoice', durations: [500, 600] }),
    rollup({ date: '2026-09-02', name: 'email', durations: [50, 60, 70] }),
    rollup({ date: '2026-09-03', name: 'notes', durations: [900] })
  ],
  exceptions: [
    exception({
      trace: 'a1',
      dateCreated: '2026-09-01T09:00:00.000Z',
      reasons: [{ status: 'error', reason: 'Supplier not found' }]
    }),
    exception({
      trace: 'a2',
      dateCreated: '2026-09-01T11:00:00.000Z',
      reasons: [
        { status: 'error', reason: 'Supplier not found' },
        { status: 'warn', reason: 'Slow' }
      ]
    })
  ]
};

const previous: PeriodData = {
  rollups: [
    rollup({
      date: '2026-08-10',
      name: 'invoice',
      durations: [100, 100, 100, 100, 100, 100, 100, 100, 100, 100]
    }),
    rollup({ date: '2026-08-11', name: 'email', durations: [50] }),
    rollup({
      date: '2026-08-12',
      name: 'contracts',
      durations: [10, 20, 30, 40]
    })
  ],
  exceptions: [
    exception({
      trace: 'b1',
      dateCreated: '2026-08-10T09:00:00.000Z',
      reasons: [{ status: 'error', reason: 'Timeout' }]
    })
  ]
};

describe('thresholdStatus', () => {
  it('flags values at or past a level, critical first', () => {
    const above = { direction: 'above' as const, warn: 0.01, critical: 0.05 };
    assert.equal(thresholdStatus(0.005, above), 'ok');
    assert.equal(thresholdStatus(0.01, above), 'warn');
    assert.equal(thresholdStatus(0.2, above), 'critical');
    assert.equal(thresholdStatus(null, above), 'ok');
    assert.equal(
      thresholdStatus(0.9, { direction: 'below', warn: 0.95 }),
      'warn'
    );
  });
});

describe('computeQuery', () => {
  it('computes an ungrouped series with its previous value and change', () => {
    const result = computeQuery(
      { series: [{ aggregate: 'count' }] },
      current,
      previous,
      periods.current
    );
    assert.deepEqual(result, {
      grouped: false,
      values: [
        {
          aggregate: 'count',
          label: 'Runs',
          value: 10,
          previous: 15,
          change: (10 - 15) / 15,
          status: 'ok'
        }
      ]
    });
  });

  it('groups by workflow, sorted by the first series, limited with a remainder', () => {
    const result = computeQuery(
      {
        groupBy: 'name',
        series: [{ aggregate: 'count' }, { aggregate: 'error_rate' }],
        limit: 2
      },
      current,
      previous,
      periods.current
    );
    assert.ok(result.grouped);
    assert.deepEqual(
      result.rows.map((r) => [r.key, r.values[0].value, r.values[0].previous]),
      [
        ['invoice', 6, 10],
        ['email', 3, 1]
      ]
    );
    assert.deepEqual(result.more, { groups: 1, runs: 1, share: 0.1 });
    assert.deepEqual(result.hiddenBreaches, []);
  });

  it('fills every time bucket in the period, without comparing buckets', () => {
    const result = computeQuery(
      { groupBy: { time: 'day' }, series: [{ aggregate: 'count' }] },
      current,
      previous,
      periods.current
    );
    assert.ok(result.grouped);
    assert.equal(result.rows.length, 30);
    assert.equal(result.rows[0].key, '2026-09-01');
    assert.equal(result.rows[0].values[0].value, 4);
    assert.equal(result.rows[3].values[0].value, 0);
    assert.equal(result.rows[0].values[0].previous, undefined);
    assert.equal(result.more, null);
  });
});

describe('computeChanges', () => {
  it('lists stopped and new workflows, and new and resolved errors', () => {
    const items = computeChanges(current, previous);
    assert.deepEqual(
      items.map((i) => `${i.kind}:${i.change}:${i.name}`),
      [
        'workflow:gone:contracts',
        'workflow:new:notes',
        'error_reason:new:Supplier not found',
        'error_reason:gone:Timeout'
      ]
    );
    assert.equal(
      items[0].detail,
      '4 runs in the previous period, none this period. Last run 12 August 2026.'
    );
  });
});

describe('summariseChanges', () => {
  const gone = (name: string): ChangeItem => ({
    kind: 'workflow',
    change: 'gone',
    name,
    detail: `${name} stopped.`
  });

  it('keeps a few changes of a kind as they are', () => {
    const items = [gone('a'), gone('b'), gone('c')];
    assert.deepEqual(summariseChanges(items, false), items);
  });

  it('collapses a kind with more than a few changes into one line', () => {
    const items = summariseChanges(
      [gone('a'), gone('b'), gone('c'), gone('d')],
      false
    );
    assert.deepEqual(items, [
      {
        kind: 'workflow',
        change: 'gone',
        name: '4 workflows',
        detail: 'a, b, c and d: ran in the previous period, none this period.',
        count: 4
      }
    ]);
  });

  it('lists collapsed changes by their labels', () => {
    const [item] = summariseChanges(
      [gone('a'), gone('b'), gone('c'), gone('d')],
      false,
      { workflow: { a: 'Alpha', d: 'Delta' }, reason: {} }
    );
    assert.equal(
      item.detail,
      'Alpha, b, c and Delta: ran in the previous period, none this period.'
    );
  });

  it('collapses any kind with more than one change when nothing ran', () => {
    const items = summariseChanges(
      [
        gone('a'),
        gone('b'),
        {
          kind: 'error_reason',
          change: 'gone',
          name: 'Timeout',
          detail: ''
        }
      ],
      true
    );
    assert.deepEqual(
      items.map((i) => i.name),
      ['2 workflows', 'Timeout']
    );
  });
});

describe('fillTemplate', () => {
  it('fills variables, and unknown ones render as nothing', () => {
    assert.equal(
      fillTemplate('{{runs}}{{runsVsPrevious}}.{{missing}}', {
        runs: '10 runs',
        runsVsPrevious: ''
      }),
      '10 runs.'
    );
  });

  it('leaves markdown spacing alone', () => {
    const markdown = '- item\n    - nested  item\n\n    code';
    assert.equal(fillTemplate(markdown, {}), markdown);
  });
});

describe('computeReport', () => {
  const definition: TemplateDefinition = {
    scope: [],
    period: { kind: 'previous_month' },
    blocks: [
      { id: 'cover', type: 'cover', title: 'Monthly health' },
      {
        id: 'summary',
        type: 'summary',
        text: '{{runs}} in {{period}}{{runsVsPrevious}}. {{failureSentence}} {{attentionSentence}}'
      },
      { id: 'attention', type: 'needs_attention' },
      {
        id: 'kpis',
        type: 'kpis',
        tiles: [
          { series: { aggregate: 'count' } },
          {
            series: {
              aggregate: 'error_rate',
              thresholds: { direction: 'above', warn: 0.01, critical: 0.5 }
            }
          }
        ]
      },
      { id: 'errors', type: 'exceptions', status: 'error' },
      { id: 'warnings', type: 'exceptions', status: 'warn' },
      { id: 'changes', type: 'changes' }
    ]
  };

  const snapshot = computeReport({ definition, periods, current, previous });
  const block = <T extends BlockResult['type']>(type: T) =>
    snapshot.blocks.find((b) => b.type === type) as Extract<
      BlockResult,
      { type: T }
    >;

  it('labels the period and its comparison', () => {
    assert.equal(snapshot.period.label, 'September 2026');
    assert.equal(snapshot.previousPeriod.label, 'August 2026');
  });

  it('flags breached thresholds, stopped workflows and new errors, worst first', () => {
    const items = block('needs_attention').items;
    assert.deepEqual(
      items.map((i) => [i.kind, i.severity]),
      [
        ['stopped', 'critical'],
        ['threshold', 'warn'],
        ['new_error', 'info']
      ]
    );
    assert.equal(items[0].title, 'contracts had no runs this period');
    assert.equal(
      items[1].title,
      'Failure rate 20.0%, above the warning level of 1.0%'
    );
    assert.equal(snapshot.attentionCount, 3);
  });

  it('flags a drop in volume of more than half', () => {
    const quiet: PeriodData = {
      rollups: [
        rollup({ date: '2026-09-01', name: 'invoice', durations: [1, 2] })
      ],
      exceptions: []
    };
    const items = computeReport({
      definition,
      periods,
      current: quiet,
      previous
    }).blocks.find((b) => b.type === 'needs_attention') as Extract<
      BlockResult,
      { type: 'needs_attention' }
    >;
    assert.ok(
      items.items.some(
        (i) =>
          i.kind === 'volume_drop' && i.title === 'Runs fell to 2, down 86.7%'
      )
    );
  });

  it('says "1 run", not "1 runs"', () => {
    const one: PeriodData = {
      rollups: [
        rollup({ date: '2026-09-01', name: 'invoice', durations: [1] })
      ],
      exceptions: []
    };
    const summary = computeReport({
      definition,
      periods,
      current: one,
      previous: { rollups: [], exceptions: [] }
    }).blocks.find((b) => b.type === 'summary') as Extract<
      BlockResult,
      { type: 'summary' }
    >;
    assert.equal(
      summary.text,
      '1 run in September 2026. No runs failed. Nothing needs attention this period.'
    );
  });

  it('says so once when nothing ran at all', () => {
    const items = (
      computeReport({
        definition,
        periods,
        current: { rollups: [], exceptions: [] },
        previous
      }).blocks.find((b) => b.type === 'needs_attention') as Extract<
        BlockResult,
        { type: 'needs_attention' }
      >
    ).items;
    assert.deepEqual(items, [
      {
        kind: 'stopped',
        severity: 'critical',
        title: 'No runs at all this period',
        detail:
          '15 runs in the previous period, across contracts, email and invoice.'
      }
    ]);
  });

  it('summarises more than three of one kind of issue in one item', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    const before: PeriodData = {
      rollups: names.map((name) =>
        rollup({ date: '2026-08-10', name, durations: [1] })
      ),
      exceptions: []
    };
    const now: PeriodData = {
      rollups: [
        rollup({ date: '2026-09-10', name: 'a', durations: [1] }),
        ...['p', 'q', 'r', 's'].map((name) =>
          rollup({ date: '2026-09-10', name, durations: [1], errorTraces: 1 })
        )
      ],
      exceptions: []
    };
    const snapshot = computeReport({
      definition: {
        scope: [],
        period: { kind: 'previous_month' },
        blocks: [
          { id: 'attention', type: 'needs_attention' },
          {
            id: 'table',
            type: 'table',
            title: 'By workflow',
            query: {
              groupBy: 'name',
              series: [
                {
                  aggregate: 'error_rate',
                  thresholds: { direction: 'above', warn: 0.5 }
                }
              ]
            }
          }
        ]
      },
      periods,
      current: now,
      previous: before
    });
    // Two of four also past critical: the item is critical, but its title only
    // claims the warning level all four are past.
    const mixed = computeReport({
      definition: {
        scope: [],
        period: { kind: 'previous_month' },
        blocks: [
          { id: 'attention', type: 'needs_attention' },
          {
            id: 'table',
            type: 'table',
            title: 'By workflow',
            query: {
              groupBy: 'name',
              series: [
                {
                  aggregate: 'error_rate',
                  thresholds: { direction: 'above', warn: 0.2, critical: 0.9 }
                }
              ]
            }
          }
        ]
      },
      periods,
      current: {
        rollups: [
          rollup({
            date: '2026-09-10',
            name: 'p',
            durations: [1],
            errorTraces: 1
          }),
          rollup({
            date: '2026-09-10',
            name: 'q',
            durations: [1],
            errorTraces: 1
          }),
          rollup({
            date: '2026-09-10',
            name: 'r',
            durations: [1, 2, 3],
            errorTraces: 1
          }),
          rollup({
            date: '2026-09-10',
            name: 's',
            durations: [1, 2, 3],
            errorTraces: 1
          })
        ],
        exceptions: []
      },
      previous: now
    });
    const mixedItem = (
      mixed.blocks[0] as Extract<BlockResult, { type: 'needs_attention' }>
    ).items.find((i) => i.kind === 'threshold')!;
    assert.equal(mixedItem.severity, 'critical');
    assert.equal(
      mixedItem.title,
      'Failure rate above the warning level for 4 workflows'
    );
    const items = (
      snapshot.blocks[0] as Extract<BlockResult, { type: 'needs_attention' }>
    ).items;
    assert.deepEqual(
      items.map((i) => [i.title, i.detail]),
      [
        ['5 workflows had no runs this period', 'b, c, d and 2 more.'],
        [
          'Failure rate above the warning level for 4 workflows',
          'p 100.0%, q 100.0%, r 100.0% and s 100.0%.'
        ]
      ]
    );
  });

  it("flags a breach in a row the table's limit cut", () => {
    const now: PeriodData = {
      rollups: [
        rollup({ date: '2026-09-10', name: 'busy', durations: [1, 2, 3, 4] }),
        rollup({
          date: '2026-09-10',
          name: 'small',
          durations: [1],
          errorTraces: 1
        })
      ],
      exceptions: []
    };
    const snapshot = computeReport({
      definition: {
        scope: [],
        period: { kind: 'previous_month' },
        blocks: [
          { id: 'attention', type: 'needs_attention' },
          {
            id: 'table',
            type: 'table',
            title: 'By workflow',
            query: {
              groupBy: 'name',
              limit: 1,
              series: [
                { aggregate: 'count' },
                {
                  aggregate: 'error_rate',
                  thresholds: { direction: 'above', warn: 0.5 }
                }
              ]
            }
          }
        ]
      },
      periods,
      current: now,
      previous: now
    });
    const table = snapshot.blocks[1] as Extract<BlockResult, { type: 'table' }>;
    assert.ok(table.result.grouped);
    assert.deepEqual(
      table.result.rows.map((r) => r.key),
      ['busy']
    );
    const items = (
      snapshot.blocks[0] as Extract<BlockResult, { type: 'needs_attention' }>
    ).items;
    assert.deepEqual(
      items.map((i) => i.title),
      ['small: Failure rate 100.0%, above the warning level of 50.0%']
    );
  });

  it('writes the summary from whole clauses', () => {
    assert.equal(
      block('summary').text,
      '10 runs in September 2026, down 33.3% on the previous period. 20.0% of runs failed; none did in the previous period. 3 items need attention.'
    );
  });

  it('groups exceptions by cause, with new causes and every affected run', () => {
    const errors = block('exceptions');
    assert.equal(errors.runs, 2);
    assert.deepEqual(errors.causes, [
      {
        reason: 'Supplier not found',
        runs: 2,
        workflows: ['invoice'],
        firstSeen: '2026-09-01T09:00:00.000Z',
        lastSeen: '2026-09-01T11:00:00.000Z',
        examples: ['a2', 'a1'],
        isNew: true
      }
    ]);
    assert.deepEqual(
      errors.affected?.map((r) => r.trace),
      ['a1', 'a2']
    );
  });

  it('counts a run that failed and also warned as failed only', () => {
    const warnings = snapshot.blocks.find(
      (b) => b.type === 'exceptions' && b.status === 'warn'
    ) as Extract<BlockResult, { type: 'exceptions' }>;
    assert.equal(warnings.runs, 0);
    assert.deepEqual(warnings.causes, []);
    assert.equal(warnings.affected, null);
  });

  it('is deterministic, so its hash is stable', () => {
    const again = computeReport({ definition, periods, current, previous });
    assert.equal(JSON.stringify(again), JSON.stringify(snapshot));
  });

  it('applies the template scope to every block', () => {
    const scoped = computeReport({
      definition: {
        ...definition,
        scope: [{ field: 'name', op: 'is', value: 'email' }]
      },
      periods,
      current,
      previous
    });
    const kpis = scoped.blocks.find((b) => b.type === 'kpis') as Extract<
      BlockResult,
      { type: 'kpis' }
    >;
    assert.equal(kpis.tiles[0].value, 3);
    assert.equal(kpis.tiles[1].value, 0);
  });

  it('compares nothing without a previous period', () => {
    const first = computeReport({
      definition,
      periods,
      current,
      previous: null
    });
    const find = <T extends BlockResult['type']>(type: T) =>
      first.blocks.find((b) => b.type === type) as Extract<
        BlockResult,
        { type: T }
      >;
    assert.equal(first.hasPrevious, false);
    assert.equal(snapshot.hasPrevious, true);
    // Figures, but nothing to hold them against.
    for (const tile of find('kpis').tiles) {
      assert.equal(tile.previous, undefined);
      assert.equal(tile.change, null);
    }
    // Thresholds still apply; stopped workflows and new errors can't be told.
    assert.deepEqual(
      find('needs_attention').items.map((i) => i.kind),
      ['threshold']
    );
    assert.deepEqual(find('changes').items, []);
    assert.ok(
      find('exceptions').causes.every((c) => !c.isNew),
      'no cause is new without a previous period'
    );
    assert.doesNotMatch(find('summary').text, /previous period/);
  });

  it('records whether each KPI tile asked to be compared', () => {
    const tiles = computeReport({
      definition: {
        ...definition,
        blocks: [
          {
            id: 'kpis',
            type: 'kpis',
            tiles: [
              { series: { aggregate: 'count' } },
              { series: { aggregate: 'count' }, compare: false }
            ]
          }
        ]
      },
      periods,
      current,
      previous: null
    }).blocks[0];
    assert.deepEqual(
      tiles.type === 'kpis' && tiles.tiles.map((t) => t.compare),
      [true, false]
    );
  });

  describe('with report labels', () => {
    const labelled = computeReport({
      definition: {
        ...definition,
        blocks: [
          ...definition.blocks,
          {
            id: 'by-workflow',
            type: 'table',
            title: 'By workflow',
            query: { series: [{ aggregate: 'count' }], groupBy: 'name' }
          }
        ]
      },
      periods,
      current,
      previous,
      labels: {
        workflow: {
          invoice: 'Invoice processing',
          contracts: 'Contract review',
          'never-ran': 'Unused'
        },
        reason: { 'Supplier not found': 'Unknown supplier' }
      }
    });
    const find = <T extends BlockResult['type']>(type: T) =>
      labelled.blocks.find((b) => b.type === type) as Extract<
        BlockResult,
        { type: T }
      >;

    it('names workflows and reasons by their labels in composed text', () => {
      const titles = find('needs_attention').items.map((i) => i.title);
      assert.ok(titles.includes('Contract review had no runs this period'));
      assert.ok(titles.includes('New error: “Unknown supplier”'));
      const newError = find('changes').items.find(
        (i) => i.kind === 'error_reason' && i.change === 'new'
      );
      assert.match(newError!.detail, /in Invoice processing\./);
    });

    it('labels grouped rows but keeps raw keys', () => {
      const table = find('table');
      assert.ok(table.result.grouped);
      const row = table.result.rows.find((r) => r.key === 'invoice');
      assert.equal(row?.label, 'Invoice processing');
    });

    it('keeps raw values in the data and records only the labels used', () => {
      assert.equal(find('exceptions').causes[0].reason, 'Supplier not found');
      assert.deepEqual(labelled.labels, {
        workflow: {
          invoice: 'Invoice processing',
          contracts: 'Contract review'
        },
        reason: { 'Supplier not found': 'Unknown supplier' }
      });
      assert.deepEqual(snapshot.labels, { workflow: {}, reason: {} });
    });
  });
});

describe('labelFor', () => {
  it('falls back to the raw value, ignoring inherited keys', () => {
    const labels = { workflow: { a: 'A' }, reason: {} };
    assert.equal(labelFor(labels, 'workflow', 'a'), 'A');
    assert.equal(labelFor(labels, 'workflow', 'b'), 'b');
    assert.equal(labelFor(labels, 'workflow', 'toString'), 'toString');
    assert.equal(labelFor(undefined, 'reason', 'x'), 'x');
  });
});

describe('computeReport with the report sent for the previous period', () => {
  const runs = (n: number) => Array<number>(n).fill(100);
  const definition: TemplateDefinition = {
    scope: [],
    period: { kind: 'previous_month' },
    blocks: [
      { id: 'summary', type: 'summary', text: '{{runs}}{{runsVsPrevious}}.' },
      { id: 'attention', type: 'needs_attention' },
      {
        id: 'kpis',
        type: 'kpis',
        tiles: [
          { series: { aggregate: 'count' } },
          {
            series: {
              aggregate: 'error_rate',
              thresholds: { direction: 'above', warn: 0.01 }
            }
          }
        ]
      },
      {
        id: 'workflows',
        type: 'table',
        title: 'Workflows',
        query: { groupBy: 'name', series: [{ aggregate: 'count' }], limit: 1 }
      }
    ]
  };

  // August as its report was sent: email was the busiest workflow.
  const sentData: PeriodData = {
    rollups: [
      rollup({
        date: '2026-08-10',
        name: 'invoice',
        durations: runs(10),
        errorTraces: 2
      }),
      rollup({ date: '2026-08-10', name: 'email', durations: runs(30) })
    ],
    exceptions: []
  };
  // August's rollups as they are now, changed since by late writes.
  const augustNow: PeriodData = {
    rollups: [
      rollup({ date: '2026-08-10', name: 'invoice', durations: runs(20) }),
      rollup({ date: '2026-08-10', name: 'email', durations: runs(5) })
    ],
    exceptions: []
  };
  const september: PeriodData = {
    rollups: [
      rollup({
        date: '2026-09-10',
        name: 'invoice',
        durations: runs(40),
        errorTraces: 1
      }),
      rollup({ date: '2026-09-10', name: 'email', durations: runs(3) })
    ],
    exceptions: []
  };

  const sent = computeReport({
    definition,
    periods: resolvePeriod({ kind: 'previous_month' }, '2026-09-01'),
    current: sentData,
    previous: null
  });
  const snapshot = computeReport({
    definition,
    periods,
    current: september,
    previous: augustNow,
    sent: { reportId: 'august-report', snapshot: sent }
  });
  const block = <T extends BlockResult['type']>(type: T) =>
    snapshot.blocks.find((b) => b.type === type) as Extract<
      BlockResult,
      { type: T }
    >;

  it('shows the figures that were sent, not recalculated ones', () => {
    const [count, errorRate] = block('kpis').tiles;
    assert.equal(count.value, 43);
    assert.equal(count.previous, 40);
    assert.equal(count.change, relativeChange(43, 40));
    assert.equal(errorRate.previous, 0.05);
  });

  it('records where they came from, and its own totals for the next report', () => {
    assert.deepEqual(snapshot.comparedWith, { reportId: 'august-report' });
    assert.deepEqual(snapshot.totals, { runs: 43, errorRate: 1 / 43 });
  });

  it('quotes them in Needs attention and the summary', () => {
    const [breach] = block('needs_attention').items;
    assert.equal(breach.detail, 'Previous period: 5.0%.');
    assert.equal(
      block('summary').text,
      `43 runs, ${describeChange(relativeChange(43, 40)!)} on the previous period.`
    );
  });

  it("recalculates a row the sent report didn't show", () => {
    const table = block('table').result;
    assert.ok(table.grouped);
    assert.equal(table.rows[0].key, 'invoice');
    assert.equal(table.rows[0].values[0].previous, 20);
  });

  it('is ignored without a previous period', () => {
    const alone = computeReport({
      definition,
      periods,
      current: september,
      previous: null,
      sent: { reportId: 'august-report', snapshot: sent }
    });
    assert.equal(alone.comparedWith, null);
    assert.equal(
      (alone.blocks[2] as Extract<BlockResult, { type: 'kpis' }>).tiles[0]
        .previous,
      undefined
    );
  });
});
