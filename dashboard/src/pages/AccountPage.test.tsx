import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn()
}));

vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('tok') }),
  useUser: () => ({ user: { id: 'u1' } }),
  useSignOut: () => vi.fn().mockResolvedValue(undefined)
}));

vi.mock('@/api/users', () => ({
  getSelf: vi.fn(),
  updateSelf: vi.fn(),
  deleteAccount: vi.fn()
}));

// Has its own queries and tests.
vi.mock('@/components/ConnectedApps', () => ({ default: () => null }));

import { deleteAccount, getSelf, type OwnedTeamEligibility } from '@/api/users';
import AccountPage from './AccountPage';

function team(overrides: Partial<OwnedTeamEligibility>): OwnedTeamEligibility {
  return {
    teamId: 't1',
    teamName: 'Acme',
    projectCount: 0,
    memberCount: 0,
    blockers: [],
    ...overrides
  };
}

function setup(ownedTeams: OwnedTeamEligibility[]) {
  vi.mocked(getSelf).mockResolvedValue({
    id: 'u1',
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    dateCreated: '2026-01-01T00:00:00Z',
    ownedTeams
  });
  vi.mocked(deleteAccount).mockResolvedValue();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <AccountPage />
    </QueryClientProvider>
  );
}

const deleteButton = () =>
  screen.findByRole('button', { name: /Delete account/ });

async function confirmDelete() {
  const user = userEvent.setup();
  await user.click(await deleteButton());
  await user.type(screen.getByLabelText('Type "DELETE" to confirm'), 'DELETE');
  const buttons = screen.getAllByRole('button', { name: 'Delete account' });
  await user.click(buttons[buttons.length - 1]);
}

describe('deleting the account', () => {
  beforeEach(() => vi.clearAllMocks());

  it('is refused while a blocker without a resolution stands, saying why', async () => {
    setup([
      team({
        blockers: [{ message: 'Acme has a live domain.', resolution: null }]
      }),
      team({ teamId: 't2', teamName: 'Globex', projectCount: 2 })
    ]);
    expect(
      await screen.findByText('Acme has a live domain.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('"Globex" has 2 project(s) - delete them first.')
    ).toBeInTheDocument();
    expect(await deleteButton()).toBeDisabled();
  });

  it('says what will be resolved, and asks for it as it deletes', async () => {
    setup([
      team({
        blockers: [
          {
            message: 'Acme has a live domain.',
            resolution: "Acme's domain is released now."
          }
        ]
      })
    ]);
    await confirmDelete();
    expect(
      screen.getByText("Acme's domain is released now.")
    ).toBeInTheDocument();
    expect(deleteAccount).toHaveBeenCalledWith('tok', true);
  });

  it('asks nothing to be resolved when nothing needs to be', async () => {
    setup([team({})]);
    await confirmDelete();
    expect(deleteAccount).toHaveBeenCalledWith('tok', false);
  });
});
