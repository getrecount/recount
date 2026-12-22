import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import DataTable from '@/components/DataTable';
import { copySelectedTables } from './tableCopy';

vi.mock('@/contexts/TeamContext', () => ({
  useIsPortalContext: () => false
}));

// Simulates a drag selection.
function select(from: Element, to: Element, end = to.textContent!.length) {
  const range = document.createRange();
  range.setStart(from.firstChild ?? from, 0);
  range.setEnd(to.firstChild ?? to, end);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

// Null when the copy was left to the browser.
function copy(target: Element): { html: string; text: string } | null {
  const data: Record<string, string> = {};
  const clipboardData = {
    setData: (type: string, value: string) => {
      data[type] = value;
    }
  };
  const proceeded = fireEvent.copy(target, { clipboardData });
  return proceeded
    ? null
    : { html: data['text/html'], text: data['text/plain'] };
}

const plans = {
  columns: [
    'Plan',
    { label: 'Rate', format: 'money', currency: 'AUD' },
    'Solar'
  ],
  rows: [
    ['Basic', 1.5, true],
    ['Saver', -2, false],
    ['Max <Plus>', 3, true]
  ],
  rowHighlights: [null, 'danger', null]
};

describe('copying a selection from a table', () => {
  it('copies the rows it touches as an email-ready table', () => {
    render(<DataTable data={plans} />);
    select(screen.getByText('Basic'), screen.getByText('Saver'));
    const copied = copy(screen.getByText('Basic'));

    expect(copied).not.toBeNull();
    const doc = new DOMParser().parseFromString(copied!.html, 'text/html');
    const rows = [...doc.querySelectorAll('tr')].map((tr) =>
      [...tr.cells].map((c) => c.textContent)
    );
    expect(rows).toEqual([
      ['Plan', 'Rate', 'Solar'],
      ['Basic', '$1.50', '✓'],
      ['Saver', '-$2.00', '—']
    ]);
    const cells = doc.querySelectorAll('tbody td');
    expect(cells[1].getAttribute('style')).toContain('text-align: right');
    expect(cells[3].getAttribute('style')).toContain('color: #cf222e');

    expect(copied!.text).toBe(
      'Plan\tRate\tSolar\nBasic\t$1.50\t✓\nSaver\t-$2.00\t—'
    );
  });

  it('keeps a cell on several lines and a cell spanning columns', () => {
    render(
      <DataTable
        data={{
          columns: ['Item', 'Amount'],
          rows: [
            [{ __cellSpan: true, span: 2, value: 'Wide' }],
            ['Line one\nLine two', 5]
          ]
        }}
      />
    );
    select(screen.getByText('Wide'), screen.getByText('5'));
    const copied = copy(screen.getByText('Wide'));
    expect(copied!.html).toMatch(/<td colspan="2"[^>]*>Wide<\/td>/);
    expect(copied!.html).toContain('>Line one<br>Line two</td>');
    // Spanning cells are padded, and a cell's lines join (a newline would
    // start a row).
    expect(copied!.text).toBe('Item\tAmount\nWide\t\nLine one Line two\t5');
  });

  it('escapes the text it copies', () => {
    render(<DataTable data={plans} />);
    select(screen.getByText('Saver'), screen.getByText('Max <Plus>'));
    const copied = copy(screen.getByText('Saver'));
    expect(copied!.html).toContain('Max &lt;Plus&gt;');
  });

  it('leaves out a row the drag only reaches the start of', () => {
    render(<DataTable data={plans} />);
    select(screen.getByText('Basic'), screen.getByText('Saver'), 0);
    const copied = copy(screen.getByText('Basic'));
    expect(copied!.text).toBe('Plan\tRate\tSolar\nBasic\t$1.50\t✓');
  });

  it('leaves copying within one cell to the browser', () => {
    render(<DataTable data={plans} />);
    select(screen.getByText('Basic'), screen.getByText('Basic'));
    expect(copy(screen.getByText('Basic'))).toBeNull();
  });

  it('leaves a selection reaching outside the table to the browser', () => {
    render(
      <div>
        <p>Before</p>
        <DataTable data={plans} />
      </div>
    );
    select(screen.getByText('Before'), screen.getByText('Saver'));
    expect(copy(screen.getByText('Saver'))).toBeNull();
  });

  it('copies each section it runs across under its title', () => {
    render(
      <DataTable
        data={{
          columns: ['Item', 'Amount'],
          sections: [
            { title: 'Income', rows: [['Salary', 100]] },
            { title: 'Costs', rows: [['Rent', 40]] }
          ]
        }}
      />
    );
    select(screen.getByText('Salary'), screen.getByText('Rent'));
    const copied = copy(screen.getByText('Salary'));
    expect(copied!.text).toBe(
      'Income\nItem\tAmount\nSalary\t100\n\nCosts\nItem\tAmount\nRent\t40'
    );
    expect(copied!.html).toContain('>Income</p>');
    expect(copied!.html).toContain('>Costs</p>');
  });

  it('counts a cell holding only a tick', () => {
    render(<DataTable data={plans} />);
    const tick = screen.getAllByRole('img', { name: 'Yes' })[0].closest('td')!;
    const range = document.createRange();
    range.setStart(screen.getByText('$1.50').firstChild!, 0);
    range.setEnd(tick, tick.childNodes.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    expect(copy(screen.getByText('$1.50'))!.text).toBe(
      'Plan\tRate\tSolar\nBasic\t$1.50\t✓'
    );
  });

  it('copies across tables that each take copies, as calculations lay out', () => {
    const table = (name: string) => (
      <div onCopy={copySelectedTables}>
        <table data-copy-table>
          <tbody>
            <tr>
              <td>{name}</td>
              <td>1</td>
            </tr>
          </tbody>
        </table>
      </div>
    );
    render(
      <div onCopy={copySelectedTables}>
        {table('First')}
        {table('Second')}
      </div>
    );
    select(screen.getByText('First'), screen.getByText('Second'));
    expect(copy(screen.getByText('First'))!.text).toBe('First\t1\n\nSecond\t1');
  });
});
