// Writes dashboard/src/test/fixtures/reportSnapshots.json. Re-run after
// changing what the engine computes:
//
//   pnpm --filter reports dashboard-fixtures

import { writeFileSync } from 'node:fs';
import path from 'node:path';

import { computeReport } from '../src/engine/compute';
import { DEFAULT_TEMPLATES } from '../src/engine/defaults';
import { sampleData } from '../src/engine/fixtures';
import { resolvePeriod } from '../src/engine/periods';

const TODAY = '2026-10-01';
const EMPTY = { rollups: [], exceptions: [] };

const snapshots: Record<string, unknown> = {};
for (const { key, definition } of DEFAULT_TEMPLATES) {
  const periods = resolvePeriod(definition.period, TODAY);
  snapshots[key] = computeReport({
    definition,
    periods,
    current: sampleData(periods.current, 1.1),
    previous: sampleData(periods.previous, 1)
  });
  snapshots[`${key}_empty`] = computeReport({
    definition,
    periods,
    current: EMPTY,
    previous: EMPTY
  });
}

const digest = DEFAULT_TEMPLATES.find((t) => t.key === 'team_digest')!;
const digestPeriods = resolvePeriod(digest.definition.period, TODAY);
snapshots.team_digest_labelled = computeReport({
  definition: digest.definition,
  periods: digestPeriods,
  current: sampleData(digestPeriods.current, 1.1),
  previous: sampleData(digestPeriods.previous, 1),
  labels: {
    workflow: { 'Lead enrichment': 'Finding new leads' },
    reason: { 'Lead enrichment error': 'Lead could not be found' }
  }
});

const out = path.join(
  import.meta.dirname,
  '../../dashboard/src/test/fixtures/reportSnapshots.json'
);
writeFileSync(out, `${JSON.stringify(snapshots, null, 2)}\n`);
console.log(`Wrote ${out}`);
