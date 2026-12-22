// Renders every default template and a sample audit records template across
// scenarios, with an index.html to flip through them:
//
//   pnpm --filter reports preview-scenarios [out-dir] [scenario...]
//   open reports/report-previews/index.html
//
// Each render runs in a child process with a time and memory cap, so a
// runaway react-pdf layout fails that one PDF rather than the machine.

import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import { computeReport, type ReportLabels } from '../src/engine/compute';
import {
  DEFAULT_TEMPLATES,
  type DefaultTemplate
} from '../src/engine/defaults';
import { exception, rollup, sampleData } from '../src/engine/fixtures';
import { EMPTY_PERIOD, type PeriodData } from '../src/engine/metrics';
import { eachDay, resolvePeriod, type DateRange } from '../src/engine/periods';
import { renderReportPdf } from '../src/render/document';
import { sampleMeta } from '../src/render/fixtures';
import type { ReportMeta } from '../src/render/layout';
import {
  buildSampleRecords,
  SAMPLE_RECORD_VARIANTS,
  SAMPLE_RECORDS_TEMPLATE,
  sampleRecordRows
} from './sampleRecords';

const TODAY = '2026-10-01';
const RENDER_TIMEOUT_MS = 60_000;
const RENDER_MAX_HEAP_MB = 1024;

type PreviewTemplate = Pick<DefaultTemplate, 'name' | 'definition'> & {
  key: string;
};

const TEMPLATES: PreviewTemplate[] = [
  ...DEFAULT_TEMPLATES,
  SAMPLE_RECORDS_TEMPLATE
];

type Scenario = {
  name: string;
  description: string;
  current: (range: DateRange) => PeriodData;
  // null: no previous period.
  previous: (range: DateRange) => PeriodData | null;
  labels?: ReportLabels;
  meta?: Partial<ReportMeta>;
  // Sample records when omitted.
  records?: keyof typeof SAMPLE_RECORD_VARIANTS;
};

const healthy = (range: DateRange) => sampleData(range, 1.1);
const lastPeriod = (range: DateRange) => sampleData(range, 1);

const SCENARIOS: Scenario[] = [
  {
    name: 'healthy',
    description:
      'Typical project: a few failures, slightly busier than last period.',
    current: healthy,
    previous: lastPeriod
  },
  {
    name: 'bad-period',
    description:
      'Invoice processing fails a third of the time with a new error, well past the critical threshold.',
    current: badPeriod,
    previous: lastPeriod
  },
  {
    name: 'empty',
    description: 'No runs in this period or the one before.',
    current: () => EMPTY_PERIOD,
    previous: () => EMPTY_PERIOD,
    records: 'empty'
  },
  {
    name: 'went-quiet',
    description: 'Ran last period, nothing this period.',
    current: () => EMPTY_PERIOD,
    previous: lastPeriod,
    records: 'empty'
  },
  {
    name: 'first-report',
    description: 'No previous period to compare with.',
    current: healthy,
    previous: () => null
  },
  {
    name: 'labelled',
    description:
      'Workflow and error reason labels set, as a portal would show.',
    current: healthy,
    previous: lastPeriod,
    labels: {
      workflow: {
        'Invoice processing': 'Supplier invoices',
        'Lead enrichment': 'Finding new leads'
      },
      reason: {
        'Invoice processing error': 'Invoice could not be read',
        'Lead enrichment error': 'Lead could not be found'
      }
    }
  },
  {
    name: 'not-final',
    description:
      'Some days not rolled up yet ("may still change"), recalculated because the template changed.',
    current: healthy,
    previous: lastPeriod,
    meta: { final: false, templateChangedOn: '2026-09-14' },
    records: 'live'
  },
  {
    name: 'branded-portal',
    description:
      "A client portal's report: logo, accent colour, portal scope, comparison copied from the last report, kept forever.",
    current: healthy,
    previous: lastPeriod,
    meta: {
      subject: 'Acme Logistics',
      scope: 'Workflows visible in the Acme Logistics portal',
      comparedWith: { reportId: '0b9e2d41-7a3c-4f18-b6e5-91d2c7a8f034' },
      keptUntil: null,
      branding: {
        logo: sampleLogo(),
        accent: '#0f766e',
        name: 'Northwind Automation'
      }
    },
    records: 'redacted'
  },
  {
    name: 'heavy',
    description:
      'Many workflows with long names and many failures, to check tables, wrapping and page breaks.',
    current: (range) => heavyData(range, 1.2),
    previous: (range) => heavyData(range, 1),
    records: 'heavy',
    meta: {
      subject:
        'Consolidated Freight & Warehousing Services International (EMEA) Ltd',
      scope:
        'Workflows whose name contains "reconciliation" in production and staging'
    }
  }
];

// One workflow failing far more, with a reason it never had before.
function badPeriod(range: DateRange): PeriodData {
  const data = sampleData(range, 1.1);
  const rollups = data.rollups.map((row) => {
    if (row.name !== 'Invoice processing') {
      return row;
    }
    const errors = Math.ceil(row.totalTraces / 3);
    return {
      ...row,
      errorTraces: errors,
      errorReasons: { 'Supplier API timed out': errors }
    };
  });
  const exceptions = [
    ...data.exceptions,
    ...rollups
      .filter((row) => row.name === 'Invoice processing')
      .flatMap((row) =>
        Array.from({ length: row.errorTraces }, (_, i) =>
          exception({
            trace: `bad-${row.date}-${i}`,
            dateCreated: `${row.date}T${String(8 + i).padStart(2, '0')}:15:00.000Z`,
            name: row.name,
            reasons: [{ status: 'error', reason: 'Supplier API timed out' }]
          })
        )
      )
  ];
  return { rollups, exceptions };
}

const HEAVY_REASONS = [
  'Upstream ERP returned HTTP 503 Service Unavailable after three retries',
  'Ledger totals did not balance against the bank statement within tolerance',
  'Missing purchase order reference',
  'Rate limited by carrier tracking API'
];

function heavyData(range: DateRange, scale: number): PeriodData {
  const regions = ['EMEA', 'North America', 'APAC', 'LATAM'];
  const kinds = [
    'Quarterly supplier reconciliation',
    'Carrier invoice reconciliation',
    'Customs declaration reconciliation',
    'Warehouse stock reconciliation',
    'Intercompany ledger reconciliation',
    'Freight accrual reconciliation'
  ];
  const workflows = kinds.flatMap((kind, k) =>
    regions.map((region, r) => ({
      name: `${kind} - ${region} region (legacy SAP bridge)`,
      environment: r % 2 ? 'staging' : 'production',
      runs: 6 + ((k * 7 + r * 3) % 20),
      failEvery: (k + r) % 4 === 0 ? 0 : 1 + ((k + r) % 3)
    }))
  );
  const rollups = [];
  const exceptions = [];
  for (const [d, date] of eachDay(range).entries()) {
    for (const [w, wf] of workflows.entries()) {
      const runs = Math.max(1, Math.round(wf.runs * scale));
      const errors = wf.failEvery && d % wf.failEvery === 0 ? 1 + (w % 3) : 0;
      const reason = HEAVY_REASONS[(w + d) % HEAVY_REASONS.length];
      rollups.push(
        rollup({
          date,
          name: wf.name,
          environment: wf.environment,
          durations: Array.from(
            { length: runs },
            (_, i) => 800 + i * 113 + w * 950
          ),
          errorTraces: errors,
          warnTraces: w % 5 === 0 ? 1 : 0,
          errorReasons: errors ? { [reason]: errors } : {}
        })
      );
      for (let i = 0; i < errors; i++) {
        exceptions.push(
          exception({
            trace: `heavy-${date}-${w}-${i}`,
            dateCreated: `${date}T${String(i * 6).padStart(2, '0')}:${String(w).padStart(2, '0')}:00.000Z`,
            name: wf.name,
            environment: wf.environment,
            reasons: [{ status: 'error', reason }]
          })
        );
      }
    }
  }
  return { rollups, exceptions };
}

// Stands in for a client's logo.
function sampleLogo(): string {
  const width = 160;
  const height = 40;
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const mark = x < height && Math.hypot(x - 20, y - 20) < 16;
      const bar = x > 50 && x < 150 && y > 14 && y < 26;
      const [r, g, b] = mark
        ? [15, 118, 110]
        : bar
          ? [22, 24, 29]
          : [255, 255, 255];
      row.set([r, g, b], 1 + x * 3);
    }
    rows.push(row);
  }
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0))
  ]);
  return `data:image/png;base64,${png.toString('base64')}`;
}

async function renderOne(
  scenario: Scenario,
  template: PreviewTemplate,
  file: string
) {
  const { definition } = template;
  const periods = resolvePeriod(definition.period, TODAY);
  const records = buildSampleRecords(
    definition,
    sampleRecordRows(
      periods.current,
      SAMPLE_RECORD_VARIANTS[scenario.records ?? 'sample']
    ),
    { portal: scenario.records === 'redacted' }
  );
  const snapshot = computeReport({
    definition,
    periods,
    current: scenario.current(periods.current),
    previous: scenario.previous(periods.previous),
    labels: scenario.labels,
    records: records.results,
    files: records.files
  });
  const cover = snapshot.blocks.find((b) => b.type === 'cover');
  const pdf = await renderReportPdf({
    snapshot,
    meta: sampleMeta({
      title: cover?.title ?? template.name,
      ...scenario.meta
    })
  });
  await writeFile(file, pdf);
}

function indexHtml(
  results: {
    scenario: Scenario;
    files: { key: string; file: string | null; error?: string }[];
  }[]
) {
  const escape = (s: string) =>
    s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const items = results
    .map(
      ({ scenario, files }) => `
      <section>
        <h2>${escape(scenario.name)}</h2>
        <p>${escape(scenario.description)}</p>
        <ul>${files
          .map(({ key, file, error }) =>
            file
              ? `<li><a href="${escape(file)}" target="pdf">${escape(key)}</a></li>`
              : `<li class="failed" title="${escape(error ?? '')}">${escape(key)} - failed</li>`
          )
          .join('')}</ul>
      </section>`
    )
    .join('');
  const first = results.flatMap((r) => r.files).find((f) => f.file)?.file ?? '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Report previews</title>
<style>
  body { margin: 0; display: flex; height: 100vh; font: 14px/1.4 system-ui, sans-serif; color: #16181d; background: #f4f5f7; }
  nav { width: 300px; overflow-y: auto; padding: 12px 16px; border-right: 1px solid #d5d9e0; background: #fff; }
  h1 { font-size: 16px; margin: 4px 0 12px; }
  h2 { font-size: 13px; margin: 16px 0 2px; }
  p { margin: 0 0 4px; color: #4a505c; font-size: 12px; }
  ul { margin: 0; padding-left: 16px; }
  a { color: #2b4c7e; }
  a.active { font-weight: 600; }
  .failed { color: #9a3412; }
  iframe { flex: 1; border: 0; }
</style>
</head>
<body>
<nav>
  <h1>Report previews</h1>
  <p>Generated ${escape(new Date().toISOString())}, as of ${TODAY}.</p>
  ${items}
</nav>
<iframe name="pdf" src="${escape(first)}"></iframe>
<script>
  for (const a of document.querySelectorAll('nav a')) {
    a.addEventListener('click', () => {
      document.querySelector('a.active')?.classList.remove('active');
      a.classList.add('active');
    });
  }
  document.querySelector('nav a')?.classList.add('active');
</script>
</body>
</html>
`;
}

// Child process: render one PDF.
if (process.argv[2] === '--one') {
  const [, , , scenarioName, key, file] = process.argv;
  const scenario = SCENARIOS.find((s) => s.name === scenarioName)!;
  const template = TEMPLATES.find((t) => t.key === key)!;
  await renderOne(scenario, template, file);
} else {
  const outDir = path.resolve(process.argv[2] ?? 'report-previews');
  const only = process.argv.slice(3);
  const scenarios = only.length
    ? SCENARIOS.filter((s) => only.includes(s.name))
    : SCENARIOS;

  const results = [];
  for (const scenario of scenarios) {
    await mkdir(path.join(outDir, scenario.name), { recursive: true });
    const files = [];
    for (const template of TEMPLATES) {
      const relative = `${scenario.name}/${template.key}.pdf`;
      const started = Date.now();
      // One at a time, never in parallel.
      const child = spawnSync(
        process.execPath,
        [
          `--max-old-space-size=${RENDER_MAX_HEAP_MB}`,
          '--import',
          'tsx',
          import.meta.filename,
          '--one',
          scenario.name,
          template.key,
          path.join(outDir, relative)
        ],
        { timeout: RENDER_TIMEOUT_MS, killSignal: 'SIGKILL', encoding: 'utf8' }
      );
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (child.status === 0) {
        console.log(`ok      ${relative} (${seconds}s)`);
        files.push({ key: template.key, file: relative });
      } else {
        const error =
          child.signal === 'SIGKILL'
            ? `timed out after ${RENDER_TIMEOUT_MS / 1000}s`
            : child.stderr.trim().split('\n').slice(-5).join('\n');
        console.log(`FAILED  ${relative}: ${error}`);
        files.push({ key: template.key, file: null, error });
      }
    }
    results.push({ scenario, files });
  }

  const index = path.join(outDir, 'index.html');
  await writeFile(index, indexHtml(results));
  console.log(`\nopen ${index}`);
}
