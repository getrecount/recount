import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import JsonView from './JsonView';

const nested = { a: 42, span: { trace_id: 'abc', depth: [1, 2] } };

function renderView(value: unknown) {
  return render(
    <JsonView
      value={value}
      code={JSON.stringify(value, null, 2)}
      label="json"
    />
  );
}

describe('JsonView', () => {
  it('renders keys and values', () => {
    renderView(nested);
    expect(screen.getByText('"a"')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText('"abc"')).toBeInTheDocument();
  });

  it('collapses a container when its row is clicked, hiding descendants', async () => {
    const user = userEvent.setup();
    renderView(nested);
    expect(screen.getByText('"trace_id"')).toBeInTheDocument();

    await user.click(screen.getByText('"span"'));

    expect(screen.queryByText('"trace_id"')).not.toBeInTheDocument();
    expect(screen.getByText('2 items')).toBeInTheDocument();
  });

  it('collapse-all then expand-all round-trips', async () => {
    const user = userEvent.setup();
    renderView(nested);

    await user.click(screen.getByTitle('Collapse all'));
    expect(screen.queryByText('"a"')).not.toBeInTheDocument();

    await user.click(screen.getByTitle('Expand all'));
    expect(screen.getByText('"a"')).toBeInTheDocument();
    expect(screen.getByText('"trace_id"')).toBeInTheDocument();
  });

  it('renders empty containers inline without a toggle', () => {
    renderView({ empty: {} });
    expect(screen.getByText('"empty"')).toBeInTheDocument();
    expect(screen.queryByText('0 items')).not.toBeInTheDocument();
  });

  it('keeps a dotted key distinct from a nested path of the same name', async () => {
    const user = userEvent.setup();
    renderView({ 'a.b': { x: 1 }, a: { b: { y: 2 } } });

    // Collapsing the dotted key must not fold the same-named nested object.
    await user.click(screen.getByText('"a.b"'));

    expect(screen.queryByText('"x"')).not.toBeInTheDocument();
    expect(screen.getByText('"y"')).toBeInTheDocument();
  });

  it('numbers only the visible lines', async () => {
    const user = userEvent.setup();
    const { container } = renderView(nested);
    const lineCount = () => container.querySelectorAll('.select-none').length;
    const expanded = lineCount();

    await user.click(screen.getByText('"span"'));

    expect(lineCount()).toBeLessThan(expanded);
  });
});
