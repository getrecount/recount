import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import {
  formatCurrency,
  formatRelativeTime,
  joinList,
  linkifyText
} from './format';

describe('formatCurrency', () => {
  it('formats whole dollar amounts', () => {
    expect(formatCurrency(500, 'usd')).toBe('$5.00');
  });

  it('formats fractional cent amounts', () => {
    expect(formatCurrency(1299, 'usd')).toBe('$12.99');
  });

  it('formats zero', () => {
    expect(formatCurrency(0, 'usd')).toBe('$0.00');
  });

  it('formats negative amounts', () => {
    expect(formatCurrency(-500, 'usd')).toBe('-$5.00');
  });

  it('respects the given currency', () => {
    expect(formatCurrency(500, 'eur')).toBe('€5.00');
  });
});

describe('linkifyText', () => {
  it('returns plain string when no URL present', () => {
    const result = linkifyText('hello world');
    expect(result).toBe('hello world');
  });

  it('renders a bare URL as a link', () => {
    render(createElement('span', null, linkifyText('https://example.com')));
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(link).toHaveTextContent('https://example.com');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('renders surrounding text with link inline', () => {
    render(
      createElement(
        'span',
        null,
        linkifyText('see https://example.com for details')
      )
    );
    expect(screen.getByText(/see/)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://example.com'
    );
    expect(screen.getByText(/for details/)).toBeInTheDocument();
  });

  it('handles pipe-separated value like "ID | https://url"', () => {
    render(
      createElement(
        'span',
        null,
        linkifyText(
          'ABC1234567DEF8 | https://www.example.gov.au/plan?id=ABC1234567DEF8'
        )
      )
    );
    expect(screen.getByText(/ABC1234567DEF8 \|/)).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'https://www.example.gov.au/plan?id=ABC1234567DEF8'
    );
  });

  it('does not swallow trailing comma into URL', () => {
    render(
      createElement(
        'span',
        null,
        linkifyText('visit https://example.com, then leave')
      )
    );
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(screen.getByText(/, then leave/)).toBeInTheDocument();
  });

  it('handles multiple URLs', () => {
    render(
      createElement(
        'span',
        null,
        linkifyText('a https://foo.com b https://bar.com c')
      )
    );
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', 'https://foo.com');
    expect(links[1]).toHaveAttribute('href', 'https://bar.com');
  });

  it('handles http URLs', () => {
    render(createElement('span', null, linkifyText('http://example.com')));
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      'http://example.com'
    );
  });
});

describe('formatRelativeTime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 11, 12, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says how long ago, within a day', () => {
    expect(formatRelativeTime(new Date(2026, 10, 11, 9, 0))).toBe(
      '3 hours ago'
    );
  });

  it('spells the date out past a day, so it reads the same anywhere', () => {
    expect(formatRelativeTime(new Date(2026, 10, 10, 10, 4))).toBe(
      '10 Nov 2026'
    );
  });
});

describe('joinList', () => {
  it('joins with commas and a final "and"', () => {
    expect(joinList([])).toBe('');
    expect(joinList(['a'])).toBe('a');
    expect(joinList(['a', 'b'])).toBe('a and b');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c');
  });
});
