import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ teamId: 'acme', projectSlug: 'alpha' })
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/components/Skeleton', () => ({
  default: () => null,
  TableSkeleton: () => null,
  useMinLoadingTime: () => false
}));
vi.mock('@/api/alertRules', () => ({
  getAlertRules: vi.fn(),
  saveAlertRule: vi.fn(),
  deleteAlertRule: vi.fn()
}));
vi.mock('@/api/teams', () => ({ getTeamMembers: vi.fn() }));
vi.mock('@/api/traces', () => ({
  getTraceEnvironments: vi.fn().mockResolvedValue(['production'])
}));
vi.mock('@/api/traceGroups', () => ({
  getTraceGroups: vi.fn().mockResolvedValue([{ name: 'Stock sync' }])
}));

import {
  deleteAlertRule,
  getAlertRules,
  saveAlertRule,
  type AlertRule
} from '@/api/alertRules';
import { getTeamMembers } from '@/api/teams';
import AlertRulesSection from './AlertRulesSection';

const member = (id: string, firstName: string, status = 'active') => ({
  id,
  firstName,
  lastName: null,
  email: `${id}@example.com`,
  role: 'member',
  dateCreated: '',
  status
});

const rule: AlertRule = {
  id: 'rule-1',
  level: 'error',
  environments: null,
  workflows: ['Stock sync'],
  frequency: 'new',
  recipients: ['ada', 'someone-who-left']
};

function renderSection() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <AlertRulesSection />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getAlertRules).mockResolvedValue([rule]);
  vi.mocked(getTeamMembers).mockResolvedValue([
    member('ada', 'Ada'),
    member('invited', 'Invited', 'pending')
  ] as never);
  vi.mocked(saveAlertRule).mockResolvedValue(rule);
});

const newRule = async (user: ReturnType<typeof userEvent.setup>) => {
  const button = await screen.findByRole('button', { name: /new alert rule/i });
  await waitFor(() => expect(button).toBeEnabled());
  await user.click(button);
  return screen.getByRole('dialog');
};

describe('AlertRulesSection', () => {
  it('creates a rule for everything unless narrowed, once someone is chosen', async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await newRule(user);
    const create = within(dialog).getByRole('button', { name: 'Create' });
    await user.click(create);
    expect(saveAlertRule).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/choose someone/i)).toBeInTheDocument();
    // An invitation can't be emailed yet.
    expect(within(dialog).queryByLabelText(/invited/i)).toBeNull();

    await user.click(within(dialog).getByLabelText(/ada/i));
    await user.click(create);
    expect(saveAlertRule).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      {
        level: 'error',
        environments: null,
        workflows: null,
        frequency: 'new',
        recipients: ['ada']
      },
      undefined
    );
  });

  it('keeps an environment typed but not added', async () => {
    const user = userEvent.setup();
    renderSection();
    const dialog = await newRule(user);
    await user.click(within(dialog).getByLabelText(/ada/i));
    await user.type(
      within(dialog).getByLabelText('Environments'),
      'production'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(vi.mocked(saveAlertRule).mock.calls[0][3].environments).toEqual([
      'production'
    ]);
  });

  it('drops people who have left when a rule is saved', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Save' })
    );
    const [, , , input, ruleId] = vi.mocked(saveAlertRule).mock.calls[0];
    expect(input).toMatchObject({
      recipients: ['ada'],
      workflows: ['Stock sync']
    });
    expect(ruleId).toBe('rule-1');
  });

  it('deletes a rule', async () => {
    const user = userEvent.setup();
    vi.mocked(deleteAlertRule).mockResolvedValue(undefined);
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(deleteAlertRule).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'rule-1'
    );
  });
});
