import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MessageSpan } from './MessageSpan';
import type { Span } from '@/types/trace';

function makeMessageSpan(
  overrides: { text?: string; level?: 'info' | 'warn' | 'error' } = {}
): Span & { type: 'message' } {
  return {
    id: '1',
    type: 'message',
    name: 'Test message',
    input: null,
    output: {
      text: overrides.text ?? null,
      level: overrides.level ?? 'info'
    },
    durationMs: null,
    order: 0,
    metadata: null
  } as Span & { type: 'message' };
}

describe('MessageSpan', () => {
  it('renders span name', () => {
    render(<MessageSpan span={makeMessageSpan()} isLast />);
    expect(screen.getByText('Test message')).toBeInTheDocument();
  });

  it('renders plain message text', () => {
    render(
      <MessageSpan span={makeMessageSpan({ text: 'hello world' })} isLast />
    );
    expect(screen.getByText('hello world')).toBeInTheDocument();
  });

  it('renders URL in message text as a link', () => {
    render(
      <MessageSpan
        span={makeMessageSpan({ text: 'see https://example.com for info' })}
        isLast
      />
    );
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('renders bare URL as a link', () => {
    render(
      <MessageSpan
        span={makeMessageSpan({ text: 'https://example.com' })}
        isLast
      />
    );
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://example.com'
    );
  });

  it('renders no link when text has no URL', () => {
    render(
      <MessageSpan span={makeMessageSpan({ text: 'no links here' })} isLast />
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  describe('deep link', () => {
    afterEach(() => {
      window.location.hash = '';
    });

    it('shows copy link button', () => {
      render(<MessageSpan span={makeMessageSpan()} isLast />);
      expect(
        screen.getByRole('button', { name: /copy link/i })
      ).toBeInTheDocument();
    });

    it('applies highlight ring when hash matches span id', () => {
      window.location.hash = '#span-1';
      const { container } = render(
        <MessageSpan span={makeMessageSpan()} isLast />
      );
      expect(
        container.querySelector('[class*="ring-accent"]')
      ).toBeInTheDocument();
    });

    it('does not apply highlight ring when hash does not match', () => {
      window.location.hash = '#span-other';
      const { container } = render(
        <MessageSpan span={makeMessageSpan()} isLast />
      );
      expect(
        container.querySelector('[class*="ring-accent"]')
      ).not.toBeInTheDocument();
    });
  });
});
