import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const team = vi.hoisted(() => ({ myRole: 'developer' as string | null }));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/contexts/TeamContext', () => ({
  useTeam: () => ({ myRole: team.myRole })
}));
vi.mock('@/api/keys', () => ({
  getApiKeys: vi.fn(),
  createApiKey: vi.fn()
}));

import { createApiKey, getApiKeys } from '@/api/keys';
import SandboxOnboarding from './SandboxOnboarding';

function renderOnboarding() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SandboxOnboarding teamId="acme" projectSlug="claims" />
    </QueryClientProvider>
  );
}

describe('SandboxOnboarding', () => {
  beforeEach(() => {
    team.myRole = 'developer';
    vi.mocked(getApiKeys).mockReset().mockResolvedValue([]);
    vi.mocked(createApiKey).mockReset();
  });

  it('creates a sandbox key and puts its secret in the setup snippet', async () => {
    vi.mocked(createApiKey).mockResolvedValue({
      id: 'k1',
      project: 'p1',
      name: 'Sandbox',
      sandbox: true,
      dateCreated: '2026-10-25T00:00:00Z',
      lastUsed: null,
      raw: 'rc_sandbox_secret'
    });
    renderOnboarding();

    await userEvent.click(
      await screen.findByRole('button', { name: /create sandbox key/i })
    );

    expect(createApiKey).toHaveBeenCalledWith(
      'token',
      'acme',
      'claims',
      'Sandbox',
      true
    );
    expect(await screen.findByText(/won't be shown again/)).toBeInTheDocument();
    expect(
      screen.getAllByText(/rc_sandbox_secret/).length
    ).toBeGreaterThanOrEqual(2);
  });

  it("says so when a key couldn't be made, and lets you try again", async () => {
    vi.mocked(createApiKey).mockRejectedValue(new Error('boom'));
    renderOnboarding();

    const button = await screen.findByRole('button', {
      name: /create sandbox key/i
    });
    await userEvent.click(button);

    expect(
      await screen.findByText(/couldn't create a key/i)
    ).toBeInTheDocument();
    expect(button).toBeEnabled();
  });

  it('names the sandbox keys a project already has', async () => {
    vi.mocked(getApiKeys).mockResolvedValue([
      {
        id: 'k0',
        project: 'p1',
        name: 'CI sandbox',
        sandbox: true,
        dateCreated: '2026-10-01T00:00:00Z',
        lastUsed: null
      }
    ]);
    renderOnboarding();

    expect(await screen.findByText(/CI sandbox/)).toBeInTheDocument();
  });

  it('switches the snippets to Python', async () => {
    renderOnboarding();
    expect(
      screen.getByText(/npm install @refactorlabs\/recount/)
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Python' }));

    expect(screen.getByText(/pip install recount-sdk/)).toBeInTheDocument();
    expect(screen.queryByText(/npm install/)).not.toBeInTheDocument();
  });

  it("asks a member to get a key, since they can't make one", () => {
    team.myRole = 'member';
    renderOnboarding();

    expect(screen.getByText(/ask a project admin/i)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /create sandbox key/i })
    ).not.toBeInTheDocument();
    expect(getApiKeys).not.toHaveBeenCalled();
  });
});
