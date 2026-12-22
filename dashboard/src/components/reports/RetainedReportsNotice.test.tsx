import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/api/reports', () => ({ getRetainedReports: vi.fn() }));

import { getRetainedReports } from '@/api/reports';
import RetainedReportsNotice from './RetainedReportsNotice';

function renderNotice(portalId?: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <RetainedReportsNotice
        teamSlug="acme"
        projectSlug="alpha"
        portalId={portalId}
      />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('RetainedReportsNotice', () => {
  it('says how many reports would go, and until when they were kept', async () => {
    vi.mocked(getRetainedReports).mockResolvedValue({
      count: 3,
      keptForever: false,
      latestExpiry: '2027-10-01T06:00:00.000Z'
    });
    const { container } = renderNotice();
    expect(await screen.findByText('3 reports')).toBeInTheDocument();
    expect(container.textContent).toMatch(
      /This project has 3 reports still within retention \(the last is kept until 1 October 2027\)\. They'll be deleted too/
    );
  });

  it("asks for a portal's reports only", async () => {
    vi.mocked(getRetainedReports).mockResolvedValue({
      count: 1,
      keptForever: true,
      latestExpiry: null
    });
    const { container } = renderNotice('portal-1');
    expect(await screen.findByText('1 report')).toBeInTheDocument();
    expect(getRetainedReports).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      expect.objectContaining({ portalId: 'portal-1' })
    );
    expect(container.textContent).toMatch(
      /This portal has 1 report still within retention \(at least one is kept forever\)/
    );
  });

  it('shows nothing when no reports are kept', async () => {
    vi.mocked(getRetainedReports).mockResolvedValue({
      count: 0,
      keptForever: false,
      latestExpiry: null
    });
    const { container } = renderNotice();
    await vi.waitFor(() => expect(getRetainedReports).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
