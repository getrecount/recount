import { afterEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import JsonEditor from './JsonEditor';

function Harness({
  initial,
  onValidChange
}: {
  initial: unknown;
  onValidChange?: (valid: boolean) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <JsonEditor
        id="json"
        label="Value"
        value={value}
        onChange={setValue}
        onValidChange={onValidChange}
      />
      <output data-testid="value">{JSON.stringify(value)}</output>
      <button onClick={() => setValue({ reset: true })}>Reset</button>
    </>
  );
}

describe('JsonEditor', () => {
  it('shows the value, formatted', () => {
    render(<Harness initial={{ a: [1, 2] }} />);
    expect(screen.getByLabelText('Value')).toHaveValue(
      JSON.stringify({ a: [1, 2] }, null, 2)
    );
  });

  it('passes on text that parses, and keeps it as typed', () => {
    render(<Harness initial={{}} />);
    fireEvent.change(screen.getByLabelText('Value'), {
      target: { value: '{"b":2}' }
    });
    expect(screen.getByTestId('value')).toHaveTextContent('{"b":2}');
    expect(screen.getByLabelText('Value')).toHaveValue('{"b":2}');
  });

  it("holds text that doesn't parse, and says why", () => {
    const onValidChange = vi.fn();
    render(<Harness initial={{ a: 1 }} onValidChange={onValidChange} />);
    fireEvent.change(screen.getByLabelText('Value'), {
      target: { value: '{"a":' }
    });
    expect(screen.getByLabelText('Value')).toHaveValue('{"a":');
    expect(screen.getByText(/Not valid JSON/)).toBeInTheDocument();
    expect(screen.getByTestId('value')).toHaveTextContent('{"a":1}');
    expect(onValidChange).toHaveBeenLastCalledWith(false);
  });

  it('starts again from a new value given from outside', () => {
    render(<Harness initial={{ a: 1 }} />);
    fireEvent.change(screen.getByLabelText('Value'), {
      target: { value: '{"a":' }
    });
    fireEvent.click(screen.getByText('Reset'));
    expect(screen.getByLabelText('Value')).toHaveValue(
      JSON.stringify({ reset: true }, null, 2)
    );
    expect(screen.queryByText(/Not valid JSON/)).not.toBeInTheDocument();
  });

  it('ties the parse error to the field', () => {
    render(<Harness initial={{ a: 1 }} />);
    const field = screen.getByLabelText('Value');
    expect(field).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.change(field, { target: { value: '{"a":' } });
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/Not valid JSON/);
  });

  describe('Enter', () => {
    const execCommand = document.execCommand;
    afterEach(() => {
      document.execCommand = execCommand;
    });

    // The caret at the end of the line holding `at`, and Enter pressed.
    // Whether Enter went ahead as normal.
    function enterAfter(at: string) {
      const field = screen.getByLabelText<HTMLTextAreaElement>('Value');
      const end = field.value.indexOf(at) + at.length;
      field.setSelectionRange(end, end);
      return fireEvent.keyDown(field, { key: 'Enter' });
    }

    it("keeps the line's indent, and adds a level after an opening bracket", () => {
      const insert = vi.fn(() => true);
      document.execCommand = insert;
      render(<Harness initial={{ a: { b: 1 }, c: [] }} />);

      expect(enterAfter('"b": 1')).toBe(false);
      expect(insert).toHaveBeenLastCalledWith('insertText', false, '\n    ');
      expect(enterAfter('"a": {')).toBe(false);
      expect(insert).toHaveBeenLastCalledWith('insertText', false, '\n    ');
      expect(enterAfter('"c": [')).toBe(false);
      expect(insert).toHaveBeenLastCalledWith('insertText', false, '\n    ');
      expect(enterAfter('{')).toBe(false);
      expect(insert).toHaveBeenLastCalledWith('insertText', false, '\n  ');
    });

    it("is left as it is where the browser can't insert text", () => {
      document.execCommand = vi.fn(() => false);
      render(<Harness initial={{ a: 1 }} />);
      expect(enterAfter('"a": 1')).toBe(true);

      // @ts-expect-error - gone, as it may be one day
      document.execCommand = undefined;
      expect(enterAfter('"a": 1')).toBe(true);
    });
  });
});
