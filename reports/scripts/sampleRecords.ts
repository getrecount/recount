// Sample records for the preview scripts, built with the same accumulator,
// CSV writer and methodology wording as real reports. The awkward records
// (formula-like text, quotes, line breaks, missing values) come first so
// they're in every PDF table and near the top of every CSV.

import {
  REDACTED,
  recordMatchesFilters,
  sha256,
  type LoadedRecordSet,
  type RecordRow,
  type TrackedField,
  type View
} from 'db';

import { csvHeader, csvRow } from '../src/engine/csv';
import type { TemplateDefinition } from '../src/engine/definition';
import { eachDay, type DateRange } from '../src/engine/periods';
import {
  describeRecord,
  describeRecordScope,
  methodologyField,
  RecordsAccumulator,
  type DataIntegrityResult,
  type MethodologyResult,
  type RecordsResult,
  type RecordsColumn,
  type ReportFileRef
} from '../src/engine/records';
import { columnsOf, columnValue, csvColumnsOf } from '../src/generator/records';

export type SampleRecords = {
  // 0 for none.
  count: number;
  // A portal's report: the client's details are redacted.
  redacted?: boolean;
  live?: boolean;
  // For wrapping.
  long?: boolean;
};

export const SAMPLE_RECORD_VARIANTS: Record<string, SampleRecords> = {
  sample: { count: 140 },
  redacted: { count: 140, redacted: true },
  live: { count: 140, live: true },
  heavy: { count: 1200, long: true },
  empty: { count: 0 }
};

const field = (
  f: Omit<TrackedField, 'description'> & { description?: string }
): TrackedField => ({ description: '', ...f });

export const SAMPLE_SET: LoadedRecordSet = {
  id: '5b0d6f2e-3c1a-4e8f-9d27-6a4b1c8e0f53',
  project: '1e7a9c34-0b5d-4f62-8a13-d9c2e6f4b071',
  name: 'Quoted plans',
  version: 3,
  dateCreated: new Date('2026-06-01T00:00:00Z'),
  definition: {
    scope: [{ field: 'name', op: 'contains', value: 'comparison' }],
    grain: { kind: 'child', groupSpan: 'Compare plans' },
    retention: '2y',
    fields: [
      field({
        key: 'comparison_id',
        label: 'Comparison ID',
        description: 'The comparison the customer ran, as the CRM knows it.',
        group: 'input',
        type: 'id',
        source: { kind: 'metadata', key: 'Comparison ID' }
      }),
      field({
        key: 'client',
        label: 'Client',
        description: 'Who the comparison was for.',
        group: 'input',
        type: 'text',
        source: { kind: 'metadata', key: 'Client' }
      }),
      field({
        key: 'postcode',
        label: 'Postcode',
        group: 'input',
        type: 'text',
        source: { kind: 'json', span: 'Read bill', path: '/postcode' }
      }),
      field({
        key: 'retailer',
        label: 'Retailer',
        description: 'The retailer offering the plan.',
        group: 'output',
        type: 'text',
        source: {
          kind: 'table',
          span: '$self',
          row: { label: 'Retailer' }
        }
      }),
      field({
        key: 'plan_name',
        label: 'Plan',
        description: 'The plan as the retailer names it.',
        group: 'output',
        type: 'text',
        source: { kind: 'span_name', span: '$self' }
      }),
      field({
        key: 'annual_cost',
        label: 'Annual cost',
        description: 'The estimated cost of the plan over a year, incl. GST.',
        group: 'output',
        type: 'money',
        source: { kind: 'json', span: '$self', path: '/annualCost' }
      }),
      field({
        key: 'saving',
        label: 'Saving',
        description:
          'How much less than the current plan it costs a year; negative when it costs more.',
        group: 'output',
        type: 'money',
        source: { kind: 'json', span: '$self', path: '/saving' }
      }),
      field({
        key: 'discount',
        label: 'Discount',
        group: 'output',
        type: 'percent',
        source: { kind: 'json', span: '$self', path: '/discount' }
      }),
      field({
        key: 'green',
        label: 'Green energy',
        group: 'output',
        type: 'boolean',
        source: { kind: 'json', span: '$self', path: '/green' }
      }),
      field({
        key: 'notes',
        label: 'Notes',
        description: "The comparison's notes on the plan.",
        group: 'output',
        type: 'text',
        source: { kind: 'json', span: '$self', path: '/notes' }
      })
    ]
  }
};

export const SAMPLE_RECORDS_TEMPLATE = {
  key: 'audit_records',
  name: 'Audit records (sample)',
  definition: {
    scope: [],
    period: { kind: 'previous_month' },
    blocks: [
      {
        id: 'cover',
        type: 'cover',
        title: 'Monthly audit pack',
        subtitle: 'Quoted plans'
      },
      { id: 'methodology', type: 'methodology' },
      { id: 'integrity', type: 'data_integrity' }
    ],
    records: [
      {
        id: 'quotes',
        title: 'Plans quoted',
        totals: ['annual_cost', 'saving'],
        view: {
          recordSet: SAMPLE_SET.id,
          columns: [
            { field: 'time' },
            { field: 'client' },
            { field: 'retailer' },
            { field: 'plan_name' },
            { field: 'annual_cost' },
            { field: 'saving' },
            { field: 'discount' }
          ],
          filters: [],
          sort: [{ field: 'time', dir: 'desc' }]
        }
      },
      {
        id: 'green',
        title: 'Green plans',
        totals: ['annual_cost'],
        view: {
          recordSet: SAMPLE_SET.id,
          columns: [
            { field: 'comparison_id' },
            { field: 'retailer' },
            { field: 'plan_name', label: 'Green plan' },
            { field: 'annual_cost' },
            { field: 'notes' }
          ],
          filters: [{ field: 'green', op: 'is', value: 'true' }],
          sort: [{ field: 'time', dir: 'desc' }]
        }
      }
    ]
  } satisfies TemplateDefinition
};

const RETAILERS = ['Northwind', 'Globex', 'Initech', 'Umbrella', 'Hooli'];
const PLANS = ['Basic', 'Saver', 'Flexi', 'Go Green', 'Business Plus'];
const CLIENTS = ['Acme Logistics', 'Bright Homes', 'Coastal Dental'];
const LONG_PLAN =
  'Residential Single Rate Market Offer with Solar Feed-in Tariff and 24-month Price Guarantee';

// Deterministic per seed.
function uuid(seed: number): string {
  const hex = (n: number) =>
    ((n * 2654435761) >>> 0).toString(16).padStart(8, '0');
  const h = hex(seed) + hex(seed + 1) + hex(seed + 2) + hex(seed + 3);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const AWKWARD: Record<string, unknown>[] = [
  {
    plan_name: '=HYPERLINK("http://example.com","Click me")',
    notes: '=1+1, a formula: should show as text in a spreadsheet',
    annual_cost: '1450.00',
    saving: '-120.50',
    discount: '-0.10'
  },
  {
    plan_name: '+61 Mobile Bundle',
    notes: 'Notes with "quotes", commas, and\na line break',
    annual_cost: '980.25',
    saving: '0.00',
    discount: '0.05'
  },
  {
    plan_name: 'Legacy plan',
    notes: 'annual_cost left over from when it was a text field',
    annual_cost: '-$12 approx',
    saving: null,
    discount: null
  }
];

// Newest first, up to three per run.
export function sampleRecordRows(
  range: DateRange,
  options: SampleRecords
): RecordRow[] {
  const days = eachDay(range);
  const liveFrom = options.live ? days.length - 2 : days.length;
  const rows: RecordRow[] = [];
  for (let i = 0; rows.length < options.count; i++) {
    const day = days.length - 1 - (i % days.length);
    const date = days[day];
    const trace = uuid(i * 4 + 1);
    const items = 1 + (i % 3);
    for (let item = 1; item <= items && rows.length < options.count; item++) {
      const n = rows.length;
      const awkward = AWKWARD[n];
      const missing = n % 17 === 5;
      const cost = (900 + ((n * 37) % 1100) + (n % 4) * 0.25).toFixed(2);
      const values: Record<string, unknown> = {
        comparison_id: `CMP-${String(10_000 + i).padStart(6, '0')}`,
        client: options.redacted ? REDACTED : CLIENTS[i % CLIENTS.length],
        postcode: options.redacted ? REDACTED : String(2000 + ((i * 13) % 900)),
        retailer: RETAILERS[(i + item) % RETAILERS.length],
        plan_name: options.long
          ? `${LONG_PLAN} (${PLANS[(n + item) % PLANS.length]})`
          : PLANS[(n + item) % PLANS.length],
        annual_cost: missing ? null : cost,
        saving: (((n * 53) % 400) - 120).toFixed(2),
        discount: ((n % 6) * 0.05).toFixed(2),
        green: (n + item) % 3 === 0,
        notes: options.long
          ? 'Includes a 24-month price guarantee, a $50 sign-up credit and monthly billing; exit fees apply in the first year.'
          : n % 5 === 0
            ? 'Price guaranteed for 12 months'
            : null,
        ...awkward
      };
      // Last in their day, so they sort near the top.
      const hour = awkward ? '21' : String((n * 7) % 21).padStart(2, '0');
      const minute = String(awkward ? 50 + n : (n * 13) % 60).padStart(2, '0');
      rows.push({
        trace,
        childOrder: item * 2,
        item,
        date,
        dateCreated: `${date}T${hour}:${minute}:00.000Z`,
        name: 'Energy plan comparison',
        environment: 'production',
        status: n % 11 === 3 ? 'warn' : n % 23 === 7 ? 'error' : null,
        recordSetVersion: day < 9 ? 2 : 3,
        values,
        problems: missing
          ? { annual_cost: 'No /annualCost in the output' }
          : null,
        alerts:
          n % 11 === 3
            ? [{ status: 'warn', reason: 'Retailer rate card is out of date' }]
            : n % 23 === 7
              ? [{ status: 'error', reason: 'Bill could not be read' }]
              : null,
        live: day >= liveFrom
      });
    }
  }
  return rows.sort((a, b) => b.dateCreated.localeCompare(a.dateCreated));
}

const EMPTY_VIEW: View = {
  recordSet: SAMPLE_SET.id,
  columns: [],
  filters: [],
  sort: []
};

export type BuiltSampleRecords = {
  results: {
    records: RecordsResult[];
    blocks: Record<string, MethodologyResult | DataIntegrityResult>;
  };
  files: ReportFileRef[];
  csvs: Map<string, string>;
};

// A portal's leaves out the project-wide figures, as a real one does.
export function buildSampleRecords(
  definition: Pick<TemplateDefinition, 'blocks' | 'records'>,
  rows: RecordRow[],
  options: { portal?: boolean } = {}
): BuiltSampleRecords {
  const set = SAMPLE_SET;
  const asColumn = (key: string): RecordsColumn =>
    columnsOf({ ...EMPTY_VIEW, columns: [{ field: key }] }, set)[0];
  const results: BuiltSampleRecords['results'] = { records: [], blocks: {} };
  const blocks = definition.blocks;
  const files: ReportFileRef[] = [];
  const csvs = new Map<string, string>();
  const accumulators: RecordsAccumulator[] = [];
  const traces = new Set<string>();
  const reportRecords = definition.records ?? [];

  for (const block of reportRecords) {
    const columns = columnsOf(block.view, set);
    const accumulator = new RecordsAccumulator(
      (block.totals ?? []).map((key) => asColumn(key)),
      set.definition.fields.map((f) => asColumn(f.key)),
      columnValue
    );
    // The block's own columns first, as a report's CSV has.
    const own = new Set(columns.map((c) => c.field));
    const csvColumns = csvColumnsOf(
      columns,
      set.definition.fields
        .filter((f) => !own.has(f.key))
        .map((f) => asColumn(f.key))
    );
    let csv = csvHeader(csvColumns);
    for (const row of rows) {
      if (!recordMatchesFilters(block.view.filters, set, row)) {
        continue;
      }
      accumulator.add(row);
      csv += csvRow(row, csvColumns, row.name, columnValue);
    }
    csvs.set(block.id, csv);
    const bytes = Buffer.byteLength(csv, 'utf8');
    const hash = sha256(csv);
    files.push({
      kind: 'csv',
      block: block.id,
      sha256: hash,
      bytes,
      rows: accumulator.total
    });
    accumulators.push(accumulator);
    accumulator.moveTraceIdsInto(traces);
    results.records.push({
      id: block.id,
      title: block.title,
      recordSet: { id: set.id, name: set.name },
      total: accumulator.total,
      traces: accumulator.traces,
      totals: accumulator.totals(),
      file: { sha256: hash, rows: accumulator.total, bytes },
      live: accumulator.live
    });
  }
  if (reportRecords.length > 0) {
    files.push({
      kind: 'manifest',
      block: null,
      sha256: sha256([...traces].sort().join('\n')),
      bytes: traces.size * 100,
      rows: traces.size
    });
  }

  const widest = accumulators.reduce<RecordsAccumulator | null>(
    (a, b) => (a && a.total >= b.total ? a : b),
    null
  );
  const notArchived = rows.filter((r) => r.live).map((r) => r.trace);
  for (const block of blocks) {
    if (block.type === 'methodology') {
      results.blocks[block.id] = {
        id: block.id,
        type: 'methodology',
        ...(block.title !== undefined && { title: block.title }),
        sets: [
          {
            id: set.id,
            name: set.name,
            record: describeRecord(set.definition),
            scope: describeRecordScope(set.definition),
            versions: [
              ...new Set(accumulators.flatMap((a) => a.definitionVersions()))
            ].sort((a, b) => a - b),
            fields: set.definition.fields.map(methodologyField)
          }
        ]
      };
    }
    if (block.type === 'data_integrity' && widest) {
      results.blocks[block.id] = {
        id: block.id,
        type: 'data_integrity',
        ...(block.title !== undefined && { title: block.title }),
        sets: [
          {
            id: set.id,
            name: set.name,
            ...widest.integrity(),
            recordsFrom: null
          }
        ],
        daysStillChanging: new Set(
          rows.filter((r) => r.live).map((r) => r.date)
        ).size,
        daysUpdatedLate: options.portal ? null : 2,
        ingestFailures: options.portal ? null : 1,
        notArchived: new Set(notArchived).size
      };
    }
  }
  return { results, files, csvs };
}
