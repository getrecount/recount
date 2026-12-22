import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/api/oauth', () => ({
  getConnections: vi.fn(),
  removeConnection: vi.fn()
}));

import { ApiError } from '@/api/client';
import { getConnections, removeConnection } from '@/api/oauth';
import ConnectedApps from './ConnectedApps';

function renderIt() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ConnectedApps />
    </QueryClientProvider>
  );
}

const claude = {
  id: 'grant-1',
  clientName: 'Claude',
  dateCreated: new Date().toISOString(),
  dateLastUsed: null
};

beforeEach(() => {
  vi.mocked(getConnections).mockReset().mockResolvedValue([claude]);
  vi.mocked(removeConnection).mockReset().mockResolvedValue();
});

describe('ConnectedApps', () => {
  it('lists the apps let in', async () => {
    renderIt();
    expect(await screen.findByText('Claude')).toBeInTheDocument();
  });

  it('says when there are none', async () => {
    vi.mocked(getConnections).mockResolvedValue([]);
    renderIt();
    expect(await screen.findByText(/No apps connected/)).toBeInTheDocument();
  });

  it('disconnecting one cuts it off and refreshes the list', async () => {
    renderIt();
    vi.mocked(getConnections).mockResolvedValue([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    await waitFor(() =>
      expect(removeConnection).toHaveBeenCalledWith('grant-1')
    );
    expect(await screen.findByText(/No apps connected/)).toBeInTheDocument();
  });

  it("says when it couldn't disconnect one", async () => {
    vi.mocked(removeConnection).mockRejectedValue(
      new ApiError(404, 'Connection not found')
    );
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByText('Connection not found')).toBeInTheDocument();
  });
});
