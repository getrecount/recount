import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: async () => 'tok' })
}));
vi.mock('@/api/portalApiKeys', () => ({
  getPortalApiKeys: vi.fn(),
  createPortalApiKey: vi.fn(),
  revokePortalApiKey: vi.fn()
}));

import { ApiError } from '@/api/client';
import {
  createPortalApiKey,
  getPortalApiKeys,
  revokePortalApiKey
} from '@/api/portalApiKeys';
import PortalApiKeysSection from './PortalApiKeysSection';

const KEY = {
  id: 'key-1',
  name: 'Client site',
  dateCreated: '2026-11-01T00:00:00.000Z',
  lastUsed: null,
  createdByName: 'Ada Lovelace'
};

function renderSection(
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
) {
  return render(
    <QueryClientProvider client={client}>
      <PortalApiKeysSection teamSlug="northwind" portalId="portal-1" />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getPortalApiKeys).mockResolvedValue([KEY]);
});

describe('PortalApiKeysSection', () => {
  it("lists the portal's keys, never used until they are", async () => {
    renderSection();
    expect(await screen.findByText('Client site')).toBeInTheDocument();
    expect(screen.getByText('Never')).toBeInTheDocument();
    expect(getPortalApiKeys).toHaveBeenCalledWith(
      'tok',
      'northwind',
      'portal-1',
      expect.anything()
    );
  });

  it('makes a key and shows it whole, once', async () => {
    vi.mocked(createPortalApiKey).mockResolvedValue({
      ...KEY,
      id: 'key-2',
      name: 'Staging',
      raw: 'portal_abc.secret'
    });
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } }
    });
    renderSection(client);
    await screen.findByText('Client site');

    await userEvent.click(screen.getByRole('button', { name: /New key/ }));
    await userEvent.type(screen.getByLabelText('Name'), '  Staging ');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(createPortalApiKey).toHaveBeenCalledWith(
      'tok',
      'northwind',
      'portal-1',
      'Staging'
    );
    expect(await screen.findByText('portal_abc.secret')).toBeInTheDocument();
    // Listed with the others, by name only.
    expect(screen.getByText('Staging')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('portal_abc.secret')).toBeNull();
    // Nor kept anywhere once the dialog's gone.
    expect(JSON.stringify(client.getQueryCache().getAll())).not.toContain(
      'portal_abc.secret'
    );
  });

  it("says why a key couldn't be made", async () => {
    vi.mocked(createPortalApiKey).mockRejectedValue(
      new ApiError(
        409,
        'A portal can have at most 10 API keys. Revoke one first.'
      )
    );
    renderSection();
    await screen.findByText('Client site');

    await userEvent.click(screen.getByRole('button', { name: /New key/ }));
    await userEvent.type(screen.getByLabelText('Name'), 'Another');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect(
      await screen.findByText(
        'A portal can have at most 10 API keys. Revoke one first.'
      )
    ).toBeInTheDocument();
  });

  it('revokes a key once its name is typed', async () => {
    vi.mocked(revokePortalApiKey).mockResolvedValue(undefined);
    renderSection();
    await screen.findByText('Client site');

    await userEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Type "Client site" to confirm'),
      'Client site'
    );
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Revoke key' })
    );

    expect(revokePortalApiKey).toHaveBeenCalledWith(
      'tok',
      'northwind',
      'portal-1',
      'key-1'
    );
    await waitFor(() => expect(screen.queryByText('Client site')).toBeNull());
    expect(screen.getByText(/No keys yet/)).toBeInTheDocument();
  });
});
