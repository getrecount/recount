import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import IssuedFiles from './IssuedFiles';
import type { IssuedFile } from '@/types/report';

const file = (overrides: Partial<IssuedFile>): IssuedFile => ({
  id: 'f',
  kind: 'csv',
  block: null,
  sha256: 'a'.repeat(64),
  bytes: 2048,
  rows: 10,
  available: true,
  ...overrides
});

const downloadButtons = () =>
  screen
    .queryAllByRole('button', { name: /^Download / })
    .map((b) => b.getAttribute('aria-label'));

describe('IssuedFiles', () => {
  it("names each CSV by the records it's of, in the template's order, after the PDF", () => {
    render(
      <IssuedFiles
        pdf={{ available: true, download: async () => '' }}
        // As the API sends them: by ID.
        files={[
          file({ id: '1', block: 'green' }),
          file({ id: '2', block: 'quotes' }),
          file({ id: '3', kind: 'manifest' })
        ]}
        records={[
          { id: 'quotes', title: 'Plans quoted' },
          { id: 'green', title: 'Green plans' }
        ]}
        download={async () => ''}
      />
    );
    expect(downloadButtons()).toEqual([
      'Download Report (PDF)',
      'Download Plans quoted (CSV)',
      'Download Green plans (CSV)',
      'Download Trace manifest'
    ]);
  });

  it('says a file has expired rather than offering it', () => {
    render(
      <IssuedFiles
        pdf={{ available: false, download: async () => '' }}
        files={[file({ available: false })]}
        download={async () => ''}
      />
    );
    expect(downloadButtons()).toEqual([]);
    expect(screen.getAllByText('Expired')).toHaveLength(2);
  });

  it('shows nothing when there is nothing to download', () => {
    const { container } = render(
      <IssuedFiles files={[]} download={async () => ''} />
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('downloads the file clicked, and says why one fails', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const download = vi
      .fn()
      .mockResolvedValueOnce('https://s3.example.com/csv')
      .mockRejectedValueOnce(new Error('This file has expired'));
    try {
      render(
        <IssuedFiles
          pdf={{ available: true, download: async () => '' }}
          files={[file({ id: 'csv-1' })]}
          download={download}
        />
      );
      const csv = screen.getByRole('button', {
        name: 'Download Records (CSV)'
      });
      fireEvent.click(csv);
      await vi.waitFor(() =>
        expect(assign).toHaveBeenCalledWith('https://s3.example.com/csv')
      );
      expect(download).toHaveBeenCalledWith('csv-1');
      await vi.waitFor(() => expect(csv).toBeEnabled());
      fireEvent.click(csv);
      expect(
        await screen.findByText('This file has expired')
      ).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
