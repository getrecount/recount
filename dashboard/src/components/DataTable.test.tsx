import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import { evaluateCalculation, type Calculation } from 'calc';

import DataTable from './DataTable';

const portal = vi.hoisted(() => ({ value: false }));
vi.mock('@/contexts/TeamContext', () => ({
  useIsPortalContext: () => portal.value
}));

const singleTable = {
  title: 'Users',
  columns: ['Name', 'Age'],
  rows: [
    ['Alice', 30],
    ['Bob', 25]
  ]
};

const clipboardWriteText = vi.fn().mockResolvedValue(undefined);
const clipboardWrite = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  vi.stubGlobal('navigator', {
    ...navigator,
    clipboard: { writeText: clipboardWriteText, write: clipboardWrite }
  });
  clipboardWriteText.mockClear();
  clipboardWrite.mockClear();
});

describe('DataTable', () => {
  describe('single table', () => {
    it('renders title', () => {
      render(<DataTable data={singleTable} />);
      expect(screen.getByText('Users')).toBeInTheDocument();
    });

    it('renders column headers', () => {
      render(<DataTable data={singleTable} />);
      expect(screen.getByText('Name')).toBeInTheDocument();
      expect(screen.getByText('Age')).toBeInTheDocument();
    });

    it('renders row values', () => {
      render(<DataTable data={singleTable} />);
      expect(screen.getByText('Alice')).toBeInTheDocument();
      expect(screen.getByText('30')).toBeInTheDocument();
    });
  });

  describe('copy button', () => {
    it('Copy button writes markdown table to clipboard', async () => {
      render(<DataTable data={singleTable} />);
      fireEvent.click(
        screen.getByRole('button', { name: 'Copy as markdown table' })
      );
      await waitFor(() => expect(clipboardWriteText).toHaveBeenCalledOnce());
      const text: string = clipboardWriteText.mock.calls[0][0];
      expect(text).toMatch(/\| NAME \| AGE \|/i);
      expect(text).toContain('Alice');
      expect(text).toContain('Bob');
    });
  });

  describe('row highlights', () => {
    it('applies highlight class to a highlighted row', () => {
      render(
        <DataTable
          data={{
            columns: ['Item', 'Amount'],
            rows: [
              ['Income', '1000'],
              ['Total', '1000']
            ],
            rowHighlights: [null, 'success']
          }}
        />
      );
      const rows = screen.getAllByRole('row');
      // rows[0] = header, rows[1] = Income, rows[2] = Total
      expect(rows[2]).toHaveClass('bg-success-muted');
      expect(rows[1]).not.toHaveClass('bg-success-muted');
    });
  });

  describe('summary', () => {
    it('renders summary chip text', () => {
      render(
        <DataTable
          data={{
            columns: ['Item'],
            rows: [['Foo']],
            summary: [
              { text: 'Total: $100' },
              { text: 'DTI: 50%', highlight: 'danger' }
            ]
          }}
        />
      );
      expect(screen.getByText('Total: $100')).toBeInTheDocument();
      expect(screen.getByText('DTI: 50%')).toBeInTheDocument();
    });

    it('applies highlight classes to summary chips', () => {
      render(
        <DataTable
          data={{
            columns: ['Item'],
            rows: [['Foo']],
            summary: [{ text: 'DTI: 50%', highlight: 'danger' }]
          }}
        />
      );
      const chip = screen.getByText('DTI: 50%');
      expect(chip).toHaveClass('bg-danger-muted');
      expect(chip).toHaveClass('text-danger');
    });
  });

  describe('URL linkification', () => {
    it('renders a URL cell value as a link', () => {
      render(
        <DataTable
          data={{
            columns: ['Link'],
            rows: [['https://example.com']]
          }}
        />
      );
      const link = screen.getByRole('link');
      expect(link).toHaveAttribute('href', 'https://example.com');
      expect(link).toHaveAttribute('target', '_blank');
    });

    it('renders mixed text and URL in a cell', () => {
      render(
        <DataTable
          data={{
            columns: ['Info'],
            rows: [['ID123 | https://example.com/plan?id=ID123']]
          }}
        />
      );
      expect(screen.getByRole('link')).toHaveAttribute(
        'href',
        'https://example.com/plan?id=ID123'
      );
      expect(screen.getByText(/ID123 \|/)).toBeInTheDocument();
    });

    it('renders plain text cells without links', () => {
      render(
        <DataTable
          data={{
            columns: ['Name'],
            rows: [['just text']]
          }}
        />
      );
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });
  });
});

describe('DataTable - calculations', () => {
  const estimate = {
    key: 'estimate',
    title: 'Estimated annual cost',
    currency: 'AUD',
    inputs: [{ key: 'days', value: 365.25, unit: 'days' }],
    lines: [
      {
        key: 'supply',
        label: 'Supply',
        quantity: 'days',
        rate: 0.670883,
        value: 245.04,
        detail: 'Plan rate'
      },
      { key: 'fee', label: 'Fee', quantity: 1, rate: 10, value: 11 },
      {
        key: 'total',
        label: 'Estimated cost (incl. GST)',
        kind: 'total',
        formula: "round(sum_kind('charge'), 2)",
        value: 256.04
      }
    ]
  };

  // A side as ingest stores it: each calculation with its results.
  const ingested = (...calcs: object[]) => ({
    calculations: calcs,
    results: calcs.map((c) => {
      const { alerts: _alerts, ...result } = evaluateCalculation(
        c as Calculation
      );
      return result;
    })
  });

  beforeEach(() => {
    portal.value = false;
  });

  it('draws the lines with Recount\u2019s formatting, and totals full width', () => {
    render(<DataTable data={ingested(estimate)} />);
    expect(screen.getByText('Estimated annual cost')).toBeInTheDocument();
    expect(screen.getByText('365.25 days')).toBeInTheDocument();
    expect(screen.getByText('$0.670883/day')).toBeInTheDocument();
    expect(screen.getByText('$245.04')).toBeInTheDocument();
    expect(
      screen.getByText('Estimated cost (incl. GST): $256.04').closest('td')
    ).toHaveAttribute('colspan', '4');
    expect(screen.getByText(/Supply\s+Plan rate/)).toBeInTheDocument();
  });

  it('shows a failed check to the team, but not in a portal unless it opts in', () => {
    const { unmount } = render(<DataTable data={ingested(estimate)} />);
    expect(screen.getByText('Fee').closest('tr')).toHaveClass(
      'bg-danger-muted'
    );
    unmount();

    portal.value = true;
    const portalView = render(<DataTable data={ingested(estimate)} />);
    expect(screen.getByText('Fee').closest('tr')).not.toHaveClass(
      'bg-danger-muted'
    );
    portalView.unmount();

    render(<DataTable data={ingested({ ...estimate, alerts: 'warn' })} />);
    expect(screen.getByText('Fee').closest('tr')).toHaveClass(
      'bg-danger-muted'
    );
  });

  it('shows a portal the check of a line that opts in on its own', () => {
    portal.value = true;
    const lines = estimate.lines.map((l) =>
      l.key === 'fee' ? { ...l, alerts: 'error' } : l
    );
    render(<DataTable data={ingested({ ...estimate, lines })} />);
    expect(screen.getByText('Fee').closest('tr')).toHaveClass(
      'bg-danger-muted'
    );
  });

  it('tells the team, not a portal, about a placeholder that names nothing', () => {
    const misnamed = {
      ...estimate,
      lines: estimate.lines.map((l) =>
        l.key === 'supply' ? { ...l, detail: 'Over {dayz}' } : l
      )
    };
    const { unmount } = render(<DataTable data={ingested(misnamed)} />);
    expect(
      screen.getByText(
        /^Estimated annual cost, Supply: \{dayz\} doesn't name an input or line/
      )
    ).toBeInTheDocument();
    unmount();

    portal.value = true;
    render(<DataTable data={ingested(misnamed)} />);
    expect(screen.queryByText(/doesn't name an input or line/)).toBeNull();
  });

  it('marks each checked line, with its working on hover, for the team only', () => {
    const { unmount } = render(<DataTable data={ingested(estimate)} />);
    const supply = screen.getByRole('img', {
      name: 'Matches its formula. 365.25 days \u00d7 0.670883 = $245.040016.'
    });
    expect(supply.closest('tr')).toHaveTextContent('Supply');
    expect(
      screen.getByRole('img', { name: /^Doesn't match its formula/ })
    ).toHaveAccessibleName(
      "Doesn't match its formula. 1 \u00d7 10 = $10.00. The line states $11.00, $1.00 off."
    );
    fireEvent.mouseEnter(supply.parentElement!);
    expect(
      screen.getByText('365.25 days \u00d7 0.670883 = $245.040016')
    ).toBeInTheDocument();
    unmount();

    portal.value = true;
    render(<DataTable data={ingested(estimate)} />);
    expect(screen.queryAllByRole('img')).toEqual([]);
  });

  it('reads a comparison with another system out as sentences', () => {
    const lines = estimate.lines.map((l) =>
      l.key === 'total'
        ? {
            ...l,
            expected: {
              value: 257,
              source: 'Billing system',
              tolerance: 0.5,
              reason: 'It bills 365 days a year'
            }
          }
        : l
    );
    render(<DataTable data={ingested({ ...estimate, lines })} />);
    expect(
      screen.getByText('Estimated cost (incl. GST): $256.04').closest('td')
    ).toContainElement(
      screen.getByRole('img', {
        name: 'Matches its formula. round(sum($245.04, $11.00), 2) = $256.04. Billing system: $257.00, $0.96 off, outside tolerance. It bills 365 days a year.'
      })
    );
  });

  it('uses the results stored at ingest rather than evaluating again', () => {
    const stored = {
      key: 'estimate',
      evaluator: '1.0.0',
      primary: 'total',
      problems: [],
      reconciliations: { within: 0, outside: 0, largest: null },
      coverage: {},
      lines: [
        {
          key: 'supply',
          status: 'pass',
          value: '245.04',
          quantity: '365.25',
          rate: '0.670883'
        },
        { key: 'fee', status: 'pass', value: '11', quantity: '1', rate: '10' },
        { key: 'total', status: 'pass', value: '256.04' }
      ]
    };
    render(
      <DataTable data={{ calculations: [estimate], results: [stored] }} />
    );
    expect(screen.getByText('Fee').closest('tr')).not.toHaveClass(
      'bg-danger-muted'
    );
  });
});

describe('DataTable - formats', () => {
  const formatted = {
    columns: [
      'Plan',
      { label: 'Cost', format: 'money', currency: 'AUD' },
      {
        label: 'Saving',
        format: 'money',
        currency: 'AUD',
        signHighlight: { positive: 'success', negative: 'danger' }
      },
      { label: 'vs reference', format: 'percent' }
    ],
    rows: [
      ['Plan A', 796.69, 1203.31, -0.05],
      ['Plan B', 1429.46, -429.46, 0.045],
      [
        'Usage',
        { __cell: true, value: 18481.65, format: 'number', unit: 'MJ', span: 3 }
      ]
    ]
  };

  it('formats numbers by column, and a typed cell by its own format', () => {
    render(<DataTable data={formatted} />);
    expect(screen.getByText('$796.69')).toBeInTheDocument();
    expect(screen.getByText('-5%')).toBeInTheDocument();
    expect(screen.getByText('4.5%')).toBeInTheDocument();
    expect(screen.getByText('18,481.65 MJ').closest('td')).toHaveAttribute(
      'colspan',
      '3'
    );
  });

  it('reads a typed cell with a unit or currency but no format as a number', () => {
    render(
      <DataTable
        data={{
          columns: ['Field', 'Value'],
          rows: [
            ['Usage', { __cell: true, value: 18481.65, unit: 'MJ' }],
            ['Bill', { __cell: true, value: 1048.5, currency: 'AUD' }],
            ['Plan', { __cell: true, value: 'Plan A' }]
          ]
        }}
      />
    );
    expect(screen.getByText('18,481.65 MJ')).toBeInTheDocument();
    expect(screen.getByText('$1,048.50')).toBeInTheDocument();
    expect(screen.getByText('Plan A')).toBeInTheDocument();
  });

  it('colours a cell by its sign', () => {
    render(<DataTable data={formatted} />);
    expect(screen.getByText('$1,203.31').closest('td')).toHaveClass(
      'text-success'
    );
    expect(screen.getByText('-$429.46').closest('td')).toHaveClass(
      'text-danger'
    );
  });

  it('colours a cell by the sign of the number shown, as rounded', () => {
    render(
      <DataTable
        data={{
          columns: [
            'Plan',
            {
              label: 'Saving',
              format: 'money',
              currency: 'AUD',
              signHighlight: { negative: 'danger', zero: 'muted' }
            },
            {
              label: 'Change',
              format: 'percent',
              places: 0,
              signHighlight: { negative: 'danger', zero: 'muted' }
            },
            {
              label: 'Usage',
              format: 'integer',
              unit: 'MJ',
              signHighlight: { negative: 'danger', zero: 'muted' }
            }
          ],
          rows: [
            ['Plan A', -0.004, -0.006, -0.4],
            ['Plan B', -0.005, -0.004, -0.5]
          ]
        }}
      />
    );
    const cell = (text: string) => screen.getByText(text).closest('td');
    // Rounded to zero as shown, so coloured as zero.
    expect(cell('$0.00')).toHaveClass('text-text-muted'); // -0.004
    expect(cell('0%')).toHaveClass('text-text-muted'); // -0.004 is -0.4%
    expect(cell('0 MJ')).toHaveClass('text-text-muted'); // -0.4
    // Rounded half away from zero, so still negative.
    expect(cell('-$0.01')).toHaveClass('text-danger'); // -0.005
    expect(cell('-1%')).toHaveClass('text-danger'); // -0.006 is -0.6%
    expect(cell('-1 MJ')).toHaveClass('text-danger'); // -0.5
  });

  it('reads a column with no format from its values', () => {
    render(
      <DataTable
        data={{
          columns: ['Plan', 'Cost', 'Included'],
          rows: [
            ['Sumo', 1018.6, 'true'],
            ['Globex', 1031.11, 'false'],
            ['Initech', '-', 'true']
          ],
          rowHighlights: ['success', null, null]
        }}
      />
    );
    // Plain numbers show to the most places any of them has.
    expect(screen.getByText('1,018.60')).toBeInTheDocument();
    expect(screen.getAllByRole('img', { name: 'Yes' })).toHaveLength(2);
    expect(screen.getByText('No')).toBeInTheDocument();
    // A highlighted row colours its name, not its figures.
    expect(screen.getByText('Sumo').closest('td')).toHaveClass('text-success');
    expect(screen.getByText('1,018.60').closest('td')).not.toHaveClass(
      'text-success'
    );
  });

  it('colours a padded number by its sign', () => {
    render(
      <DataTable
        data={{
          columns: [
            'Plan',
            {
              label: 'Saving',
              signHighlight: { positive: 'success', negative: 'danger' }
            }
          ],
          rows: [
            ['Plan A', -1.5],
            ['Plan B', 2.25]
          ]
        }}
      />
    );
    expect(screen.getByText('-1.50').closest('td')).toHaveClass('text-danger');
    expect(screen.getByText('2.25').closest('td')).toHaveClass('text-success');
  });

  it('leaves whole numbers as written, so codes like postcodes keep their shape', () => {
    render(
      <DataTable
        data={{ columns: ['Suburb', 'Postcode'], rows: [['Sydney', 2000]] }}
      />
    );
    expect(screen.getByText('2000')).toBeInTheDocument();
  });

  it('copies padded numbers, and yes/no as written, as markdown', async () => {
    render(
      <DataTable
        data={{
          columns: ['Plan', 'Cost', 'Included'],
          rows: [
            ['Sumo', 1018.6, 'true'],
            ['Globex', 1031.11, 'false']
          ]
        }}
      />
    );
    fireEvent.click(screen.getByLabelText('Copy as markdown table'));
    await waitFor(() => expect(clipboardWriteText).toHaveBeenCalled());
    expect(clipboardWriteText.mock.calls[0][0]).toContain(
      '| Sumo | 1,018.60 | true |'
    );
  });

  it('copies the formatted values as markdown', async () => {
    render(<DataTable data={formatted} />);
    fireEvent.click(screen.getByLabelText('Copy as markdown table'));
    await waitFor(() => expect(clipboardWriteText).toHaveBeenCalled());
    expect(clipboardWriteText.mock.calls[0][0]).toContain(
      '| Plan A | $796.69 | $1,203.31 | -5% |'
    );
  });
});
