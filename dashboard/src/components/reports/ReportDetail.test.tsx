import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { Fingerprints } from './ReportDetail';

describe('Fingerprints', () => {
  it('keeps the fingerprints folded away until asked for', () => {
    render(
      <Fingerprints
        entries={[
          { label: 'PDF', value: 'b'.repeat(64) },
          // Two CSVs can share a label once their records are gone.
          { label: 'Records (CSV)', value: 'c'.repeat(64) },
          { label: 'Records (CSV)', value: 'd'.repeat(64) }
        ]}
      />
    );
    const toggle = screen.getByRole('button', { name: /Fingerprints/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('b'.repeat(64))).not.toBeVisible();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    for (const hash of ['b', 'c', 'd']) {
      expect(screen.getByText(hash.repeat(64))).toBeVisible();
    }
  });
});
