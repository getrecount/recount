import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import IOBlock from './IOBlock';

describe('IOBlock', () => {
  it('renders children', () => {
    render(
      <IOBlock type="input">
        <p>child content</p>
      </IOBlock>
    );
    expect(screen.getByText('child content')).toBeInTheDocument();
  });

  it('hides label by default', () => {
    render(
      <IOBlock type="input">
        <p>content</p>
      </IOBlock>
    );
    expect(screen.queryByText('in')).not.toBeInTheDocument();
    expect(screen.queryByText('out')).not.toBeInTheDocument();
  });

  it('shows "in" pill for input when showLabel is true', () => {
    render(
      <IOBlock type="input" showLabel>
        <p>content</p>
      </IOBlock>
    );
    expect(screen.getByText('in')).toBeInTheDocument();
  });

  it('shows "out" pill for output when showLabel is true', () => {
    render(
      <IOBlock type="output" showLabel>
        <p>content</p>
      </IOBlock>
    );
    expect(screen.getByText('out')).toBeInTheDocument();
  });
});
