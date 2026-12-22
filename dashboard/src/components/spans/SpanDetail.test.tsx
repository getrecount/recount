import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import SpanDetail from './SpanDetail';
import type { Span } from '@/types/trace';

function makeSpan(overrides: object = {}): Span {
  return {
    id: '1',
    type: 'json',
    name: 'Test Span',
    description: null,
    input: null,
    output: null,
    alerts: null,
    durationMs: null,
    order: 0,
    parentOrder: null,
    metadata: null,
    visibility: 'internal',
    ...overrides
  } as Span;
}

describe('SpanDetail', () => {
  it('shows "Visible to portal users" badge when portal users see the span', () => {
    render(<SpanDetail span={makeSpan({ visibility: 'portal' })} />);
    expect(
      screen.getByRole('img', { name: 'Visible to portal users' })
    ).toBeInTheDocument();
  });

  it('hides "Visible to portal users" badge when only the team sees the span', () => {
    render(<SpanDetail span={makeSpan({ visibility: 'internal' })} />);
    expect(
      screen.queryByRole('img', { name: 'Visible to portal users' })
    ).not.toBeInTheDocument();
  });

  it('renders span name', () => {
    render(<SpanDetail span={makeSpan({ name: 'Fetch user' })} />);
    expect(screen.getByText('Fetch user')).toBeInTheDocument();
  });

  it('shows duration when present', () => {
    render(<SpanDetail span={makeSpan({ durationMs: 250 })} />);
    expect(screen.getByText('250ms')).toBeInTheDocument();
  });

  it('omits duration when null', () => {
    render(<SpanDetail span={makeSpan({ durationMs: null })} />);
    expect(screen.queryByText(/ms$/)).not.toBeInTheDocument();
  });

  describe('alerts', () => {
    it('renders the label and check values', () => {
      render(
        <SpanDetail
          span={makeSpan({
            input: { x: 1 },
            alerts: [
              {
                label: 'Over threshold',
                level: 'error',
                status: 'error',
                checks: [{ target: 'x', value: 1 }]
              }
            ]
          })}
        />
      );
      expect(screen.getByText(/Over threshold: x: 1/)).toBeInTheDocument();
    });

    it('a check with no value reads as its target alone', () => {
      render(
        <SpanDetail
          span={makeSpan({
            input: { x: 1 },
            alerts: [
              {
                label: "Estimate: 1 formula couldn't be evaluated",
                level: 'error',
                status: 'error',
                origin: 'recount',
                checks: [{ target: 'Typo: There’s no input called "dayz".' }]
              }
            ]
          })}
        />
      );
      expect(
        screen.getByText(
          /couldn't be evaluated: Typo: There’s no input called "dayz"\.$/
        )
      ).toBeInTheDocument();
    });

    it('renders just the label for an alert with no checks', () => {
      render(
        <SpanDetail
          span={makeSpan({
            input: { x: 1 },
            alerts: [{ label: 'Just a flag', level: 'warn', status: 'warn' }]
          })}
        />
      );
      expect(screen.getByText(/Just a flag/)).toBeInTheDocument();
    });
  });

  it('renders extraActions when provided', () => {
    render(
      <SpanDetail span={makeSpan()} extraActions={<button>Split</button>} />
    );
    expect(screen.getByRole('button', { name: 'Split' })).toBeInTheDocument();
  });
});
