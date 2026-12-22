import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import { spanMetaRow } from './SpanMeta';
import type { Span } from '@/types/trace';

function makeSpan(overrides: Partial<Span> = {}): Span {
  return {
    id: '1',
    name: 'span',
    type: 'json',
    input: null,
    output: null,
    durationMs: null,
    ...overrides
  } as Span;
}

describe('spanMetaRow', () => {
  it('returns null when there is nothing to show', () => {
    expect(spanMetaRow(makeSpan())).toBeNull();
  });

  it('renders method, url and status for http spans', () => {
    render(
      <>
        {spanMetaRow(
          makeSpan({
            type: 'http',
            input: { method: 'POST', url: 'https://example.com/v1' },
            output: { status: 201 }
          })
        )}
      </>
    );
    expect(screen.getByText('POST')).toBeInTheDocument();
    expect(screen.getByText('https://example.com/v1')).toBeInTheDocument();
    expect(screen.getByText('201')).toBeInTheDocument();
  });

  it('renders query type and target for db spans', () => {
    render(
      <>
        {spanMetaRow(
          makeSpan({
            type: 'db',
            metadata: { queryType: 'sql', table: 'accounts' }
          })
        )}
      </>
    );
    expect(screen.getByText('SQL')).toBeInTheDocument();
    expect(screen.getByText('accounts')).toBeInTheDocument();
  });

  it('renders duration alone when the span has no http or db meta', () => {
    render(<>{spanMetaRow(makeSpan({ durationMs: 388 }))}</>);
    expect(screen.getByText('388ms')).toBeInTheDocument();
  });
});
