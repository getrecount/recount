import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import { LlmInput, LlmOutput } from './LlmSpan';

const input = {
  provider: 'anthropic',
  model: 'claude-sonnet-5',
  messages: [{ role: 'user', content: 'hello' }]
};

describe('LlmInput', () => {
  it('shows provider and model when labelled', () => {
    render(<LlmInput data={input} showLabel />);
    expect(screen.getByText('anthropic · claude-sonnet-5')).toBeInTheDocument();
    expect(screen.getByText('prompt')).toBeInTheDocument();
  });

  it('still shows provider and model when unlabelled', () => {
    render(<LlmInput data={input} />);
    expect(screen.getByText('anthropic · claude-sonnet-5')).toBeInTheDocument();
  });

  it('renders each message with its role', () => {
    render(<LlmInput data={input} showLabel />);
    expect(screen.getByText('user')).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument();
  });

  it('renders a bare prompt string', () => {
    render(<LlmInput data={{ prompt: 'summarise this' }} />);
    expect(screen.getByText('summarise this')).toBeInTheDocument();
  });

  it('shows a plain prompt after the system prompt', () => {
    render(
      <LlmInput data={{ system: 'Be brief', prompt: 'summarise this' }} />
    );
    expect(screen.getByText('Be brief')).toBeInTheDocument();
    expect(screen.getByText('summarise this')).toBeInTheDocument();
  });

  it('shows the system prompt first, as a system message', () => {
    render(<LlmInput data={{ ...input, system: 'Be brief' }} showLabel />);
    const roles = screen
      .getAllByText(/^(system|user)$/)
      .map((e) => e.textContent);
    expect(roles).toEqual(['system', 'user']);
    expect(screen.getByText('Be brief')).toBeInTheDocument();
  });

  it('shows redacted messages and content as the marker', () => {
    render(
      <LlmInput
        data={{
          system: { __redacted: true },
          messages: [{ role: 'user', content: { __redacted: true } }]
        }}
      />
    );
    expect(screen.getAllByText('******')).toHaveLength(2);
  });

  it('renders nothing when there is no prompt, messages or model', () => {
    const { container } = render(<LlmInput data={{}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('LlmOutput', () => {
  it('renders a string response', () => {
    render(<LlmOutput data={{ response: 'done' }} showLabel />);
    expect(screen.getByText('done')).toBeInTheDocument();
    expect(screen.getByText('response')).toBeInTheDocument();
  });

  it('renders a structured response as json', () => {
    render(<LlmOutput data={{ response: { ok: true } }} showLabel />);
    expect(screen.getByText('"ok"')).toBeInTheDocument();
  });

  it('shows a redacted response as the marker', () => {
    render(<LlmOutput data={{ response: { __redacted: true } }} showLabel />);
    expect(screen.getByText('******')).toBeInTheDocument();
  });

  it('renders nothing when there is no response', () => {
    const { container } = render(<LlmOutput data={{}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
