import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import type { RecordsApi } from '@/api/records';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/hooks/useTraceData', () => ({
  useProject: () => ({ data: { timezone: 'UTC' } })
}));
vi.mock('@/components/PageHeader', () => ({
  default: () => null,
  PageBody: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/components/records/RecordsExplorer', () => ({
  default: ({ preview }: { preview?: boolean | null }) => (
    <p>preview: {String(preview)}</p>
  )
}));
const access = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('@/hooks/useRecordsApi', () => ({
  usePortalRecordsApi: () => ({
    api: { scope: ['portal'], access: access.fn } as unknown as RecordsApi,
    portalSlug: 'client'
  })
}));

import PortalRecordsPage from './PortalRecordsPage';

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <PortalRecordsPage />
    </QueryClientProvider>
  );
  return client;
}

describe('PortalRecordsPage', () => {
  it("holds exports until it knows it's a team member's preview, then says so", async () => {
    let answer: (value: { preview: boolean }) => void = () => {};
    access.fn.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderPage();
    expect(screen.getByText('preview: null')).toBeInTheDocument();
    answer({ preview: true });
    expect(await screen.findByText('preview: true')).toBeInTheDocument();
  });

  it('treats a member as a member', async () => {
    access.fn.mockResolvedValue({ preview: false });
    renderPage();
    expect(await screen.findByText('preview: false')).toBeInTheDocument();
  });

  it("holds exports if it can't tell", async () => {
    access.fn.mockRejectedValue(new Error('down'));
    const client = renderPage();
    await waitFor(() =>
      expect(client.getQueryState(['portal', 'access'])?.status).toBe('error')
    );
    // Still unknown once the check has failed.
    expect(screen.getByText('preview: null')).toBeInTheDocument();
  });
});
