import assert from 'node:assert/strict';
import { describe, it, vi } from 'vitest';

import { DEFAULT_TEMPLATES } from '../engine/defaults';
import { renderReportPdf } from './document';
import { sampleMeta, sampleSnapshot } from './fixtures';

// Rendering is slow, so this checks each template once per kind of data.
describe('renderReportPdf', () => {
  for (const { key } of DEFAULT_TEMPLATES) {
    for (const data of [
      'sample',
      'empty',
      'went quiet',
      'first report'
    ] as const) {
      it(`renders ${key} with ${data} data`, async () => {
        const pdf = await renderReportPdf({
          snapshot: sampleSnapshot(key, data),
          meta: sampleMeta()
        });
        assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
        assert.ok(pdf.length > 10_000);
      });
    }
  }

  it('renders branding, provisional data and a comparison report', async () => {
    const logo =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/eL9GtQAAAABJRU5ErkJggg==';
    const pdf = await renderReportPdf({
      snapshot: sampleSnapshot('monthly_health', 'sample'),
      meta: sampleMeta({
        final: false,
        keptUntil: null,
        comparedWith: { reportId: '0b9e6d1c-0000-4000-8000-000000000000' },
        branding: { logo, accent: '#0f766e', name: 'Acme' }
      })
    });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  });

  it('renders a line chart', async () => {
    const snapshot = sampleSnapshot('monthly_health', 'sample');
    snapshot.blocks = snapshot.blocks.map((b) =>
      b.type === 'chart' ? { ...b, kind: 'line' } : b
    );
    const pdf = await renderReportPdf({ snapshot, meta: sampleMeta() });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  });

  it('renders a comparison recalculated after a template change', async () => {
    const pdf = await renderReportPdf({
      snapshot: sampleSnapshot('exceptions_log', 'sample'),
      meta: sampleMeta({ templateChangedOn: '2026-09-12' })
    });
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  });

  it('renders records, with or without the blocks describing them', async () => {
    const snapshot = sampleSnapshot('monthly_health', 'sample');
    const records = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        id: `r${i}`,
        title: `Records ${i}`,
        recordSet: { id: 'set', name: 'Quoted plans' },
        total: i === 0 ? 0 : 1200,
        traces: i === 0 ? 0 : 640,
        totals: [
          {
            field: 'cost',
            label: 'Annual cost',
            type: 'money' as const,
            value: '1450.00'
          }
        ],
        file: { sha256: 'a'.repeat(64), rows: 1200, bytes: 4096 },
        live: i === 1
      }));
    for (const blocks of [
      snapshot.blocks,
      [
        ...snapshot.blocks,
        { id: 'how', type: 'methodology' as const, sets: [] }
      ]
    ]) {
      const pdf = await renderReportPdf({
        snapshot: { ...snapshot, blocks, records: records(12) },
        meta: sampleMeta()
      });
      assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    }
  });

  it('breaks data integrity across pages for a record set of 100 fields', async () => {
    const snapshot = sampleSnapshot('monthly_health', 'sample');
    // Labels repeat, as two fields' can.
    const coverage = Array.from({ length: 100 }, (_, i) => ({
      field: `f${i}`,
      label: `Usage tier ${(i % 50) + 1} rate`,
      supplied: i
    }));
    const set = (id: string) => ({
      id,
      name: `Quoted plans ${id}`,
      records: 100,
      traces: 50,
      withProblems: 0,
      withAlerts: 0,
      coverage,
      recordsFrom: null
    });
    // Every line kept: React drops or repeats children with the same key.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let pdf: Buffer;
    let calls: unknown[][];
    try {
      pdf = await renderReportPdf({
        snapshot: {
          ...snapshot,
          blocks: [
            {
              id: 'integrity',
              type: 'data_integrity' as const,
              sets: [set('a'), set('b')],
              daysStillChanging: 0,
              daysUpdatedLate: 0,
              ingestFailures: 0,
              notArchived: 0
            }
          ]
        },
        meta: sampleMeta()
      });
    } finally {
      // Read before restoring, which clears them.
      calls = [...errors.mock.calls];
      errors.mockRestore();
    }
    const keyErrors = calls.filter((call) =>
      String(call[0]).includes('same key')
    );
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    // 200 lines take several pages, not one kept whole.
    const pages = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? [];
    assert.ok(pages.length >= 3, `${pages.length} pages`);
    assert.equal(keyErrors.length, 0);
  }, 30_000);
});
