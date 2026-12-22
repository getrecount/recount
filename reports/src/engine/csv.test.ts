import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { REDACTED, type RecordRow } from 'db';

import {
  addDecimal,
  BOM,
  csvCell,
  csvHeader,
  csvRow,
  isDecimal,
  type CsvColumn
} from './csv';

const row: RecordRow = {
  trace: '11111111-1111-1111-1111-111111111111',
  childOrder: 10,
  item: 2,
  date: '2026-09-30',
  dateCreated: '2026-09-30T03:00:00.000Z',
  name: 'Postcode comparison',
  environment: 'production',
  status: null,
  recordSetVersion: 2,
  values: {
    plan: 'PLAN100001',
    cost: '6585.00',
    delta: '-0.10',
    note: '=HYPERLINK("x")',
    retailer: 'Smith, Jones & "Co"',
    secret: REDACTED
  },
  problems: null,
  alerts: null,
  live: false
};

const columns: CsvColumn[] = [
  { field: 'plan', header: 'Plan ID', type: 'id' },
  { field: 'cost', header: 'Annual cost', type: 'money' },
  { field: 'delta', header: 'vs reference', type: 'percent' },
  { field: 'note', header: 'Note', type: 'text' },
  { field: 'retailer', header: 'Retailer', type: 'text' },
  { field: 'secret', header: 'Secret', type: 'text' }
];

describe('canonical CSV', () => {
  it('starts with a byte order mark and the leading columns', () => {
    assert.equal(
      csvHeader(columns),
      `${BOM}Trace ID,Item,Time (UTC),Local date,Workflow,Environment,Status,Definition version,Plan ID,Annual cost,vs reference,Note,Retailer,Secret\n`
    );
  });

  it('writes a row: quoting, formula guard on text only, exact decimals', () => {
    assert.equal(
      csvRow(row, columns, 'Comparisons', (r, field) => r.values[field]),
      '11111111-1111-1111-1111-111111111111,2,2026-09-30T03:00:00.000Z,2026-09-30,Comparisons,production,,2,PLAN100001,6585.00,-0.10,"\'=HYPERLINK(""x"")","Smith, Jones & ""Co""",Redacted\n'
    );
  });

  it('guards every formula-starting character in text and IDs', () => {
    for (const start of ['=', '+', '-', '@', '\t', '\r']) {
      assert.equal(
        csvCell(`${start}1`, 'text').replace(/^"|"$/g, '').startsWith("'"),
        true,
        JSON.stringify(start)
      );
    }
    assert.equal(csvCell('-0.10', 'money'), '-0.10');
    assert.equal(csvCell('-0.10', 'number'), '-0.10');
  });

  it('guards a non-decimal value in a number or date column', () => {
    assert.equal(csvCell('=1+1', 'number'), "'=1+1");
    assert.equal(csvCell('-1e3', 'money'), "'-1e3");
    assert.equal(csvCell('@x', 'date'), "'@x");
  });

  it('is byte-for-byte the same for the same rows', () => {
    const write = () =>
      csvHeader(columns) + csvRow(row, columns, 'W', (r, f) => r.values[f]);
    assert.equal(write(), write());
  });
});

describe('addDecimal', () => {
  it('adds exactly, keeping the larger scale', () => {
    assert.equal(addDecimal('0.1', '0.2'), '0.3');
    assert.equal(addDecimal('6585.00', '7010.5'), '13595.50');
    assert.equal(addDecimal('-1.25', '1'), '-0.25');
    assert.equal(addDecimal('-1.25', '-0.75'), '-2.00');
    assert.equal(addDecimal('0', '0.05'), '0.05');
  });

  it('recognises decimals', () => {
    assert.equal(isDecimal('12.50'), true);
    assert.equal(isDecimal('-0.1'), true);
    assert.equal(isDecimal('1e3'), false);
    assert.equal(isDecimal(12), false);
  });
});
