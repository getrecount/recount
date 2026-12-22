import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

import ExpiryLabel from './ExpiryLabel';

const NOW = new Date('2026-12-11T12:00:00Z');
const inHours = (h: number) =>
  new Date(NOW.getTime() + h * 60 * 60 * 1000).toISOString();

describe('ExpiryLabel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('counts the hours within the day', () => {
    render(<ExpiryLabel date={inHours(17)} />);

    expect(screen.getByText('Expires in 17 hours')).toBeInTheDocument();
  });

  it('says once it has expired', () => {
    render(<ExpiryLabel date={inHours(-1)} />);

    expect(screen.getByText('Expired')).toBeInTheDocument();
  });

  it('counts the days further off', () => {
    render(<ExpiryLabel date={inHours(72)} />);

    expect(screen.getByText('Expires in 3 days')).toBeInTheDocument();
  });

  it('says nothing further off when only worth a mention close', () => {
    const { container } = render(<ExpiryLabel date={inHours(72)} soonOnly />);

    expect(container).toBeEmptyDOMElement();
  });

  it('still warns close up when only worth a mention close', () => {
    render(<ExpiryLabel date={inHours(2)} soonOnly />);

    expect(screen.getByText('Expires in 2 hours')).toBeInTheDocument();
  });
});
