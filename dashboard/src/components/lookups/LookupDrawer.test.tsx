import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/api/lookups', () => ({ runTraceLookup: vi.fn() }));

import { ApiError } from '@/api/client';
import { runTraceLookup, type LookupResult } from '@/api/lookups';
import LookupDrawer from './LookupDrawer';

const lookup = {
  id: 'lookup-1',
  kind: 'fetch' as const,
  label: 'View customer',
  metadataKey: 'Customer ID',
  href: null
};
const target = {
  teamSlug: 'acme',
  projectSlug: 'alpha',
  traceId: 'trace-1',
  sandbox: false
};

const found: LookupResult = {
  status: 'ok',
  title: 'Ada Lovelace',
  url: 'https://admin.example.com/customers/cus_42',
  sections: [
    {
      label: 'Account',
      fields: [
        { label: 'Tier', value: 'Gold' },
        { label: 'Seats', value: 12 },
        { label: 'Active', value: true },
        { label: 'Notes', value: null }
      ]
    },
    { label: 'Empty', fields: [] }
  ],
  raw: { title: 'Ada Lovelace', internal: 'kept-in-raw' },
  durationMs: 40
};

function renderDrawer({ portal = false, onClose = vi.fn() } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <LookupDrawer
        lookup={lookup}
        value="cus_42"
        target={target}
        portal={portal}
        onClose={onClose}
      />
    </QueryClientProvider>
  );
  return { onClose };
}

describe('LookupDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(runTraceLookup).mockResolvedValue(found);
  });

  it("shows the record's sections and fields", async () => {
    renderDrawer();

    expect(
      await screen.findByRole('heading', { name: 'Ada Lovelace' })
    ).toBeInTheDocument();
    expect(screen.getByText('Account')).toBeInTheDocument();
    expect(screen.getByText('Gold')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Yes')).toBeInTheDocument();
    // A section with nothing in it isn't shown.
    expect(screen.queryByText('Empty')).toBeNull();
    expect(
      screen.getByRole('link', { name: /open in admin\.example\.com/i })
    ).toHaveAttribute('href', 'https://admin.example.com/customers/cus_42');
  });

  it('shows the response as it came, when asked', async () => {
    const user = userEvent.setup();
    renderDrawer();
    await user.click(await screen.findByRole('button', { name: 'Raw' }));
    expect(screen.getByText(/kept-in-raw/)).toBeInTheDocument();
    expect(screen.queryByText('Gold')).toBeNull();
  });

  it('titles a record without one by its value', async () => {
    vi.mocked(runTraceLookup).mockResolvedValue({ ...found, title: null });
    renderDrawer();
    expect(
      await screen.findByRole('heading', { name: 'cus_42' })
    ).toBeInTheDocument();
  });

  it('says when nothing was found', async () => {
    vi.mocked(runTraceLookup).mockResolvedValue({
      status: 'not_found',
      durationMs: 5
    });
    renderDrawer();
    expect(
      await screen.findByText('Nothing found for cus_42.')
    ).toBeInTheDocument();
  });

  it('tells the team what went wrong, with what came back', async () => {
    vi.mocked(runTraceLookup).mockResolvedValue({
      status: 'error',
      error: 'invalid',
      httpStatus: 200,
      raw: { customer: 'unexpected-shape' },
      durationMs: 5
    });
    renderDrawer();
    expect(
      await screen.findByText(/isn't in the format lookups show/)
    ).toBeInTheDocument();
    expect(screen.getByText(/unexpected-shape/)).toBeInTheDocument();
  });

  it('tells a portal member less', async () => {
    vi.mocked(runTraceLookup).mockResolvedValue({
      status: 'error',
      error: 'rejected',
      httpStatus: 401,
      raw: { detail: 'bad signature' },
      durationMs: 5
    });
    renderDrawer({ portal: true });
    expect(
      await screen.findByText("This couldn't be loaded right now.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/audience/)).toBeNull();
    expect(screen.queryByText(/bad signature/)).toBeNull();
  });

  it('passes on being asked to wait', async () => {
    vi.mocked(runTraceLookup).mockRejectedValue(
      new ApiError(429, 'Too many lookups. Try again in a minute.')
    );
    renderDrawer();
    expect(
      await screen.findByText('Too many lookups. Try again in a minute.')
    ).toBeInTheDocument();
  });

  it('asks again on refresh, and closes', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDrawer();
    await screen.findByText('Gold');
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(runTraceLookup).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
