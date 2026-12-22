import { computeReport, type ReportSnapshot } from '../engine/compute';
import { defaultTemplate, type DefaultTemplate } from '../engine/defaults';
import { sampleData } from '../engine/fixtures';
import type { PeriodData } from '../engine/metrics';
import { resolvePeriod } from '../engine/periods';
import type { ReportMeta } from './layout';

// 'first report': no previous period to compare with.
export type SampleData = 'sample' | 'empty' | 'went quiet' | 'first report';

const EMPTY: PeriodData = { rollups: [], exceptions: [] };

export function sampleSnapshot(
  key: DefaultTemplate['key'],
  data: SampleData,
  today = '2026-10-01'
): ReportSnapshot {
  const { definition } = defaultTemplate(key);
  const periods = resolvePeriod(definition.period, today);
  return computeReport({
    definition,
    periods,
    current:
      data === 'sample' || data === 'first report'
        ? sampleData(periods.current, 1.1)
        : EMPTY,
    previous:
      data === 'first report'
        ? null
        : data === 'empty'
          ? EMPTY
          : sampleData(periods.previous, 1)
  });
}

export function sampleMeta(overrides: Partial<ReportMeta> = {}): ReportMeta {
  return {
    reportId: '7c1f3a92-5e04-4b8d-9a61-2f0c8d4e1b37',
    title: 'Monthly health report',
    subject: 'Acme Logistics',
    timezone: 'Europe/London',
    generatedAt: '2026-10-03T06:05:12.000Z',
    final: true,
    snapshotHash:
      '9f2c41d8e6a0b7c35d1f4e2a8b9c0d7e6f5a4b3c2d1e0f9a8b7c6d5e07b3e41a',
    keptUntil: '2033-10-03',
    comparedWith: null,
    templateChangedOn: null,
    scope: 'All workflows in all environments',
    branding: { logo: null, accent: null, name: 'Northwind Automation' },
    verifyUrl: 'app.recount.dev/-/verify',
    ...overrides
  };
}
