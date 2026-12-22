import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import ChartBlock from './ChartBlock';

// SDKs send NaN as null: a gap in a chart, nothing in a pie.
describe('ChartBlock with a point of no value', () => {
  it.each(['line', 'bar', 'scatter', 'pie'] as const)(
    'renders a %s chart',
    (type) => {
      render(
        <ChartBlock
          data={{
            title: 'Monthly cost',
            type,
            labels: ['Jan', 'Feb', 'Mar'],
            series: [{ name: 'Cost', data: [1, null, 3] }]
          }}
        />
      );
      expect(screen.getByText('Monthly cost')).toBeInTheDocument();
    }
  );
});
