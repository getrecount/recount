// Writes the sample audit records CSVs to open in a spreadsheet:
//
//   pnpm --filter reports preview-csv [out-dir] [variant...]
//
// The first rows are the awkward ones: formula-like text (should show as
// text), a negative decimal (should stay a number), commas, quotes and line
// breaks.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { resolvePeriod } from '../src/engine/periods';
import {
  buildSampleRecords,
  SAMPLE_RECORD_VARIANTS,
  SAMPLE_RECORDS_TEMPLATE,
  sampleRecordRows
} from './sampleRecords';

const TODAY = '2026-10-01';

const outDir = path.resolve(process.argv[2] ?? 'report-previews', 'csv');
const only = process.argv.slice(3);
const variants = Object.entries(SAMPLE_RECORD_VARIANTS).filter(
  ([name]) => only.length === 0 || only.includes(name)
);

const { definition } = SAMPLE_RECORDS_TEMPLATE;
const periods = resolvePeriod(definition.period, TODAY);
for (const [name, options] of variants) {
  await mkdir(path.join(outDir, name), { recursive: true });
  const { csvs } = buildSampleRecords(
    definition,
    sampleRecordRows(periods.current, options),
    { portal: options.redacted }
  );
  for (const [block, csv] of csvs) {
    const file = path.join(outDir, name, `${block}.csv`);
    await writeFile(file, csv, 'utf8');
    console.log(file);
  }
}
