import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';

import { ThemeProvider } from '@/contexts/ThemeContext';
import { HttpRequest, HttpResponse } from './HttpSpan';

function Wrapper({ children }: { children: React.ReactNode }) {
  return <ThemeProvider>{children}</ThemeProvider>;
}

describe('HttpRequest', () => {
  it('renders nothing when no headers and no body', () => {
    const { container } = render(<HttpRequest data={{}} />, {
      wrapper: Wrapper
    });
    expect(container).toBeEmptyDOMElement();
  });

  it('renders request headers section', () => {
    render(
      <HttpRequest
        data={{
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer tok'
          }
        }}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.getByText('Request Headers')).toBeInTheDocument();
    expect(screen.getByText('Content-Type')).toBeInTheDocument();
    expect(screen.getByText('application/json')).toBeInTheDocument();
  });

  it('omits headers section when headers object is empty', () => {
    render(<HttpRequest data={{ headers: {} }} />, { wrapper: Wrapper });
    expect(screen.queryByText('Request Headers')).not.toBeInTheDocument();
  });

  it('renders text body as pre element', () => {
    render(
      <HttpRequest data={{ content_type: 'text', body: 'hello world' }} />,
      { wrapper: Wrapper }
    );
    expect(screen.getByText('Request Body')).toBeInTheDocument();
    expect(screen.getByText('hello world').tagName).toBe('PRE');
  });

  it('renders form body as key-value table', () => {
    render(
      <HttpRequest
        data={{
          content_type: 'form',
          body: { username: 'alice', password: 'secret' }
        }}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.getByText('Request Body')).toBeInTheDocument();
    expect(screen.getByText('username')).toBeInTheDocument();
    expect(screen.getByText('alice')).toBeInTheDocument();
  });

  it('renders json body as a foldable tree', () => {
    render(<HttpRequest data={{ body: { key: 'value' } }} />, {
      wrapper: Wrapper
    });
    expect(screen.getByText('Request Body')).toBeInTheDocument();
    expect(screen.getByTitle('Collapse all')).toBeInTheDocument();
    expect(screen.getByText('"key"')).toBeInTheDocument();
  });

  it('omits body section when body is null', () => {
    render(<HttpRequest data={{ body: null }} />, { wrapper: Wrapper });
    expect(screen.queryByText('Request Body')).not.toBeInTheDocument();
  });
});

describe('HttpResponse', () => {
  it('renders response headers section', () => {
    render(<HttpResponse data={{ headers: { 'X-Request-Id': 'abc123' } }} />, {
      wrapper: Wrapper
    });
    expect(screen.getByText('Response Headers')).toBeInTheDocument();
    expect(screen.getByText('X-Request-Id')).toBeInTheDocument();
  });

  it('renders response body section', () => {
    render(<HttpResponse data={{ content_type: 'text', body: 'ok' }} />, {
      wrapper: Wrapper
    });
    expect(screen.getByText('Response Body')).toBeInTheDocument();
    expect(screen.getByText('ok')).toBeInTheDocument();
  });

  it('renders nothing when no headers and no body', () => {
    const { container } = render(<HttpResponse data={{}} />, {
      wrapper: Wrapper
    });
    expect(container).toBeEmptyDOMElement();
  });
});

describe('panel labels', () => {
  it('names request panels without a separate pill', () => {
    render(
      <HttpRequest
        data={{ headers: { Accept: 'application/json' }, body: { a: 1 } }}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.getByText('Request Headers')).toBeInTheDocument();
    expect(screen.getByText('Request Body')).toBeInTheDocument();
    expect(screen.queryByText('request')).not.toBeInTheDocument();
  });

  it('names response panels without a separate pill', () => {
    render(
      <HttpResponse
        data={{ headers: { 'X-Request-Id': 'abc' }, body: { a: 1 } }}
      />,
      { wrapper: Wrapper }
    );
    expect(screen.getByText('Response Headers')).toBeInTheDocument();
    expect(screen.getByText('Response Body')).toBeInTheDocument();
    expect(screen.queryByText('response')).not.toBeInTheDocument();
  });
});
