import userEvent from '@testing-library/user-event';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

import { ThemeProvider } from '@/contexts/ThemeContext';
import SpanStep from './SpanStep';
import type { Span } from '@/types/trace';

function Wrapper({ children }: { children: React.ReactNode }) {
  return <ThemeProvider>{children}</ThemeProvider>;
}

function makeSpan(overrides: object = {}): Span {
  return {
    id: '1',
    type: 'json',
    name: 'Test Span',
    description: null,
    input: null,
    output: null,
    durationMs: null,
    order: 0,
    metadata: null,
    ...overrides
  } as Span;
}

function makeDbSpan(
  overrides: {
    metadata?: {
      collection?: string;
      table?: string;
      queryType?: 'sql' | 'nosql';
    } | null;
    input?: Record<string, unknown> | null;
    output?: Record<string, unknown> | null;
    name?: string;
  } = {}
): Span {
  return {
    id: '1',
    type: 'db',
    name: overrides.name ?? 'Test Span',
    description: null,
    input: overrides.input ?? null,
    output: overrides.output ?? null,
    durationMs: null,
    order: 0,
    metadata: overrides.metadata ?? null
  } as Span;
}

describe('SpanStep', () => {
  it('renders span name', () => {
    render(<SpanStep span={makeSpan({ name: 'fetch user' })} isLast={true} />, {
      wrapper: Wrapper
    });
    expect(screen.getByText('fetch user')).toBeInTheDocument();
  });

  it('shows formatted duration', () => {
    render(<SpanStep span={makeSpan({ durationMs: 450 })} isLast={true} />, {
      wrapper: Wrapper
    });
    expect(screen.getByText('450ms')).toBeInTheDocument();
  });

  it('shows duration in seconds when >= 1000ms', () => {
    render(<SpanStep span={makeSpan({ durationMs: 2500 })} isLast={true} />, {
      wrapper: Wrapper
    });
    expect(screen.getByText('2.50s')).toBeInTheDocument();
  });

  it('omits duration when durationMs is null', () => {
    render(<SpanStep span={makeSpan({ durationMs: null })} isLast={true} />, {
      wrapper: Wrapper
    });
    expect(screen.queryByText(/ms|s$/)).not.toBeInTheDocument();
  });

  it('shows description when expanded', async () => {
    const user = userEvent.setup();
    render(
      <SpanStep
        span={makeSpan({
          input: { x: 1 },
          description: 'Fetches user profile from cache'
        })}
        isLast={true}
      />,
      { wrapper: Wrapper }
    );
    await user.click(screen.getAllByRole('button')[0]);
    expect(
      screen.getByText('Fetches user profile from cache')
    ).toBeInTheDocument();
  });

  it('does not show description block when description is null', async () => {
    const user = userEvent.setup();
    render(
      <SpanStep
        span={makeSpan({ input: { x: 1 }, description: null })}
        isLast={true}
      />,
      { wrapper: Wrapper }
    );
    await user.click(screen.getAllByRole('button')[0]);
    expect(screen.queryByRole('paragraph')).not.toBeInTheDocument();
  });

  describe('alerts', () => {
    it('renders the label and check values', async () => {
      const user = userEvent.setup();
      render(
        <SpanStep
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
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      await user.click(screen.getAllByRole('button')[0]);
      expect(screen.getByText(/Over threshold: x: 1/)).toBeInTheDocument();
    });

    it('renders just the label for an alert with no checks', async () => {
      const user = userEvent.setup();
      render(
        <SpanStep
          span={makeSpan({
            input: { x: 1 },
            alerts: [{ label: 'Just a flag', level: 'warn', status: 'warn' }]
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      await user.click(screen.getAllByRole('button')[0]);
      expect(screen.getByText(/Just a flag/)).toBeInTheDocument();
    });

    it('does not render alerts with status "ok"', async () => {
      const user = userEvent.setup();
      render(
        <SpanStep
          span={makeSpan({
            input: { x: 1 },
            alerts: [
              {
                label: 'Max DTI (40%)',
                level: 'error',
                status: 'ok',
                checks: [{ target: 'DTI', value: 0.2 }]
              }
            ]
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      await user.click(screen.getAllByRole('button')[0]);
      expect(screen.queryByText(/Max DTI/)).not.toBeInTheDocument();
    });
  });

  it('disables button when span has no input or output', () => {
    render(<SpanStep span={makeSpan()} isLast={true} />, { wrapper: Wrapper });
    expect(screen.getAllByRole('button')[0]).toBeDisabled();
  });

  it('enables button when span has input', () => {
    render(
      <SpanStep span={makeSpan({ input: { key: 'val' } })} isLast={true} />,
      { wrapper: Wrapper }
    );
    expect(screen.getAllByRole('button')[0]).not.toBeDisabled();
  });

  it('expands to show input on click', async () => {
    const user = userEvent.setup();
    render(
      <SpanStep
        span={makeSpan({ type: 'json', input: { message: 'hello' } })}
        isLast={true}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.queryByText(/"message"/)).not.toBeInTheDocument();
    await user.click(screen.getAllByRole('button')[0]);
    expect(screen.getByText(/"message"/)).toBeInTheDocument();
  });

  it('collapses on second click', async () => {
    const user = userEvent.setup();
    render(<SpanStep span={makeSpan({ input: { x: 1 } })} isLast={true} />, {
      wrapper: Wrapper
    });
    const toggle = screen.getAllByRole('button')[0];
    await user.click(toggle);
    expect(screen.getByText(/"x"/)).toBeInTheDocument();
    await user.click(toggle);
    expect(screen.queryByText(/"x"/)).not.toBeInTheDocument();
  });

  it('expands to show output on click', async () => {
    const user = userEvent.setup();
    render(
      <SpanStep span={makeSpan({ output: { result: 42 } })} isLast={true} />,
      { wrapper: Wrapper }
    );
    await user.click(screen.getAllByRole('button')[0]);
    expect(screen.getByText(/"result"/)).toBeInTheDocument();
  });

  it('shows in/out labels when both input and output exist', async () => {
    const user = userEvent.setup();
    render(
      <SpanStep
        span={makeSpan({ input: { a: 1 }, output: { b: 2 } })}
        isLast={true}
      />,
      { wrapper: Wrapper }
    );
    await user.click(screen.getAllByRole('button')[0]);
    expect(screen.getByText('in')).toBeInTheDocument();
    expect(screen.getByText('out')).toBeInTheDocument();
  });

  it('hides in/out labels when only one of input or output exists', async () => {
    const user = userEvent.setup();
    render(
      <SpanStep span={makeSpan({ output: { result: 42 } })} isLast={true} />,
      { wrapper: Wrapper }
    );
    await user.click(screen.getAllByRole('button')[0]);
    expect(screen.queryByText('in')).not.toBeInTheDocument();
    expect(screen.queryByText('out')).not.toBeInTheDocument();
  });

  describe('http span', () => {
    it('shows method and url', () => {
      render(
        <SpanStep
          span={makeSpan({
            type: 'http',
            input: { method: 'GET', url: '/api/users' }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(screen.getByText('GET')).toBeInTheDocument();
      expect(screen.getByText('/api/users')).toBeInTheDocument();
    });

    it('shows status code', () => {
      render(
        <SpanStep
          span={makeSpan({
            type: 'http',
            input: { method: 'POST', url: '/api' },
            output: { status: 201 }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(screen.getByText('201')).toBeInTheDocument();
    });

    it('omits status when output has none', () => {
      render(
        <SpanStep
          span={makeSpan({
            type: 'http',
            input: { method: 'GET', url: '/api' },
            output: null
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(screen.queryByText(/^\d{3}$/)).not.toBeInTheDocument();
    });

    it('shows request/response sections when expanded', async () => {
      const user = userEvent.setup();
      render(
        <SpanStep
          span={makeSpan({
            type: 'http',
            input: {
              method: 'GET',
              url: '/api',
              headers: { Accept: 'application/json' }
            },
            output: {
              status: 200,
              headers: { 'Content-Type': 'application/json' }
            }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      await user.click(screen.getAllByRole('button')[0]);
      expect(screen.getByText('Request Headers')).toBeInTheDocument();
      expect(screen.getByText('Response Headers')).toBeInTheDocument();
    });
  });

  describe('type badge', () => {
    it('shows type badge for json spans', () => {
      render(<SpanStep span={makeSpan({ type: 'json' })} isLast={true} />, {
        wrapper: Wrapper
      });
      expect(screen.getByText('json')).toBeInTheDocument();
    });
  });

  describe('message span', () => {
    it('renders message text inline', () => {
      render(
        <SpanStep
          span={makeSpan({
            type: 'message',
            output: { text: 'Cache miss, falling back to DB', level: 'info' }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(
        screen.getByText('Cache miss, falling back to DB')
      ).toBeInTheDocument();
    });

    it('renders a copy link button', () => {
      render(
        <SpanStep
          span={makeSpan({
            type: 'message',
            output: { text: 'msg', level: 'info' }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(
        screen.getByRole('button', { name: /copy link/i })
      ).toBeInTheDocument();
    });

    it('shows span name', () => {
      render(
        <SpanStep
          span={makeSpan({
            type: 'message',
            name: 'Checkpoint',
            output: { text: 'All good', level: 'info' }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(screen.getByText('Checkpoint')).toBeInTheDocument();
    });
  });

  describe('db span', () => {
    it('shows SQL label when queryType is sql', () => {
      render(
        <SpanStep
          span={makeDbSpan({ metadata: { queryType: 'sql' } })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(screen.getByText('SQL')).toBeInTheDocument();
    });

    it('shows SQL · table when table name present', () => {
      render(
        <SpanStep
          span={makeDbSpan({ metadata: { queryType: 'sql', table: 'users' } })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(screen.getByText('SQL · users')).toBeInTheDocument();
    });

    it('shows collection name for nosql db span', () => {
      render(
        <SpanStep
          span={makeDbSpan({ metadata: { collection: 'docs' } })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      expect(screen.getByText('docs')).toBeInTheDocument();
    });

    it('expands to show query for sql db span', async () => {
      const user = userEvent.setup();
      render(
        <SpanStep
          span={makeDbSpan({
            metadata: { queryType: 'sql' },
            input: { query: 'SELECT * FROM users' }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      await user.click(screen.getAllByRole('button')[0]);
      expect(
        screen.getByText(
          (_, el) =>
            el?.tagName === 'PRE' &&
            !!el.textContent?.includes('SELECT * FROM users')
        )
      ).toBeInTheDocument();
    });

    it('expands to show result stats', async () => {
      const user = userEvent.setup();
      render(
        <SpanStep
          span={makeDbSpan({
            metadata: { collection: 'docs' },
            output: { count: 42 }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      await user.click(screen.getAllByRole('button')[0]);
      expect(screen.getByText('42')).toBeInTheDocument();
    });

    it('shows query/result pills when both input and output exist', async () => {
      const user = userEvent.setup();
      render(
        <SpanStep
          span={makeDbSpan({
            metadata: { queryType: 'sql' },
            input: { query: 'SELECT 1' },
            output: { count: 1 }
          })}
          isLast={true}
        />,
        { wrapper: Wrapper }
      );
      await user.click(screen.getAllByRole('button')[0]);
      expect(screen.getByText('query')).toBeInTheDocument();
      expect(screen.getByText('result')).toBeInTheDocument();
    });
  });

  describe('deep link', () => {
    afterEach(() => {
      window.location.hash = '';
    });

    it('shows copy link button', () => {
      render(<SpanStep span={makeSpan()} isLast />, { wrapper: Wrapper });
      expect(
        screen.getByRole('button', { name: /copy link/i })
      ).toBeInTheDocument();
    });

    it('starts collapsed when no hash', () => {
      render(<SpanStep span={makeSpan({ input: { value: 42 } })} isLast />, {
        wrapper: Wrapper
      });
      expect(screen.queryByText(/"value"/)).not.toBeInTheDocument();
    });

    it('auto-expands when hash matches span id', () => {
      window.location.hash = '#span-1';
      render(<SpanStep span={makeSpan({ input: { value: 42 } })} isLast />, {
        wrapper: Wrapper
      });
      expect(screen.getByText(/"value"/)).toBeInTheDocument();
    });

    it('does not expand when hash matches a different id', () => {
      window.location.hash = '#span-other';
      render(<SpanStep span={makeSpan({ input: { value: 42 } })} isLast />, {
        wrapper: Wrapper
      });
      expect(screen.queryByText(/"value"/)).not.toBeInTheDocument();
    });

    it('applies highlight when hash matches span id', () => {
      window.location.hash = '#span-1';
      const { container } = render(<SpanStep span={makeSpan()} isLast />, {
        wrapper: Wrapper
      });
      expect(
        container.querySelector('[class*="bg-accent"]')
      ).toBeInTheDocument();
    });
  });
});

describe('SpanStep controlled expansion', () => {
  const span = makeSpan({
    description: 'Volume discount rule',
    output: { pct: 12 }
  });

  it('follows the expanded prop instead of its own state', () => {
    const { rerender } = render(
      <SpanStep
        span={span}
        isLast
        expanded={false}
        onExpandedChange={() => {}}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.queryByText('Volume discount rule')).not.toBeInTheDocument();

    rerender(
      <SpanStep span={span} isLast expanded onExpandedChange={() => {}} />
    );
    expect(screen.getByText('Volume discount rule')).toBeInTheDocument();
  });

  it('reports toggles without expanding itself', async () => {
    const onExpandedChange = vi.fn();
    render(
      <SpanStep
        span={span}
        isLast
        expanded={false}
        onExpandedChange={onExpandedChange}
      />,
      { wrapper: Wrapper }
    );

    await userEvent.click(screen.getByRole('button', { name: /Test Span/ }));

    expect(onExpandedChange).toHaveBeenCalledWith(true);
    expect(screen.queryByText('Volume discount rule')).not.toBeInTheDocument();
  });
});
