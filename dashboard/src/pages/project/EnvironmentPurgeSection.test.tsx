import { describe, it, expect, vi, beforeEach } from 'vitest';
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
  TableSkeleton: () => null,
  useMinLoadingTime: () => false
}));
vi.mock('@/api/environmentPurges', () => ({
  getEnvironmentPurges: vi.fn(),
  previewEnvironmentPurge: vi.fn(),
  requestEnvironmentPurge: vi.fn(),
  confirmEnvironmentPurge: vi.fn()
}));

import { ApiError } from '@/api/client';
import {
  confirmEnvironmentPurge,
  getEnvironmentPurges,
  previewEnvironmentPurge,
  requestEnvironmentPurge,
  type EnvironmentPurge
} from '@/api/environmentPurges';
import EnvironmentPurgeSection from './EnvironmentPurgeSection';

const done: EnvironmentPurge = {
  id: 'purge-0',
  environment: 'preview',
  requestedByEmail: 'blake@example.com',
  dateConfirmed: '2026-11-01T00:00:00Z',
  dateCompleted: '2026-11-01T00:02:00Z',
  tracesDeleted: 1234,
  recordsDeleted: 1
};

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <EnvironmentPurgeSection />
    </QueryClientProvider>
  );
}

async function upToTheCode() {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: /purge an environment/i })
  );
  const dialog = screen.getByRole('dialog');
  await user.selectOptions(
    within(dialog).getByLabelText('Environment'),
    'staging'
  );
  await user.type(
    within(dialog).getByLabelText('Type "staging" to confirm'),
    'staging'
  );
  await user.click(
    within(dialog).getByRole('button', { name: 'Email me a code' })
  );
  await screen.findByLabelText('Confirmation code');
  return user;
}

describe('EnvironmentPurgeSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEnvironmentPurges).mockResolvedValue({
      environments: ['production', 'staging'],
      purges: [done]
    });
    vi.mocked(previewEnvironmentPurge).mockResolvedValue({
      traces: 42,
      capped: false
    });
    vi.mocked(requestEnvironmentPurge).mockResolvedValue({
      id: 'purge-1',
      email: 'avery@example.com'
    });
    vi.mocked(confirmEnvironmentPurge).mockResolvedValue({
      ...done,
      id: 'purge-1',
      environment: 'staging',
      dateCompleted: null
    });
  });

  it('lists the purges so far, who started them and what they deleted', async () => {
    renderSection();
    const row = (await screen.findByText('blake@example.com')).closest('tr')!;
    expect(within(row).getByText('preview')).toBeInTheDocument();
    expect(within(row).getByText('1,234 traces, 1 record')).toBeInTheDocument();
    expect(within(row).getByText('Done')).toBeInTheDocument();
  });

  it("can't be started when there's no environment to purge", async () => {
    vi.mocked(getEnvironmentPurges).mockResolvedValue({
      environments: [],
      purges: []
    });
    renderSection();
    expect(
      await screen.findByText(
        'No environments have sent this project traces yet.'
      )
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /purge an environment/i })
    ).toBeDisabled();
  });

  it('asks for the environment typed out before emailing a code', async () => {
    renderSection();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: /purge an environment/i })
    );
    const dialog = screen.getByRole('dialog');
    const send = within(dialog).getByRole('button', {
      name: 'Email me a code'
    });
    expect(send).toBeDisabled();

    await user.selectOptions(
      within(dialog).getByLabelText('Environment'),
      'staging'
    );
    expect(
      await within(dialog).findByText('42 traces', { exact: false })
    ).toBeInTheDocument();
    expect(previewEnvironmentPurge).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'staging',
      expect.anything()
    );

    const confirmField = within(dialog).getByLabelText(
      'Type "staging" to confirm'
    );
    await user.type(confirmField, 'stagin');
    expect(send).toBeDisabled();
    await user.type(confirmField, 'g');
    expect(send).toBeEnabled();

    // Another environment has to be typed out afresh.
    await user.selectOptions(
      within(dialog).getByLabelText('Environment'),
      'production'
    );
    expect(send).toBeDisabled();
    expect(requestEnvironmentPurge).not.toHaveBeenCalled();
  });

  it('purges once the emailed code is entered', async () => {
    renderSection();
    const user = await upToTheCode();
    expect(requestEnvironmentPurge).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'staging'
    );
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('avery@example.com')).toBeInTheDocument();

    const purge = within(dialog).getByRole('button', {
      name: 'Purge staging'
    });
    expect(purge).toBeDisabled();
    await user.type(
      within(dialog).getByLabelText('Confirmation code'),
      '123456'
    );
    await user.click(purge);

    expect(confirmEnvironmentPurge).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'purge-1',
      '123456'
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    // The list is fetched again, to show the purge running.
    expect(getEnvironmentPurges).toHaveBeenCalledTimes(2);
  });

  it("says when the code isn't right, and lets them try again", async () => {
    vi.mocked(confirmEnvironmentPurge).mockRejectedValueOnce(
      new ApiError(400, "That code isn't right. Check it and try again.")
    );
    renderSection();
    const user = await upToTheCode();
    const dialog = screen.getByRole('dialog');
    const field = within(dialog).getByLabelText('Confirmation code');

    await user.type(field, '000000');
    await user.click(
      within(dialog).getByRole('button', { name: 'Purge staging' })
    );
    expect(
      await within(dialog).findByText(
        "That code isn't right. Check it and try again."
      )
    ).toBeInTheDocument();
    expect(field).toHaveValue('');

    await user.type(field, '123456');
    await user.click(
      within(dialog).getByRole('button', { name: 'Purge staging' })
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
  });

  it('confirms with the latest code after sending a new one', async () => {
    renderSection();
    const user = await upToTheCode();
    vi.mocked(requestEnvironmentPurge).mockResolvedValueOnce({
      id: 'purge-2',
      email: 'avery@example.com'
    });
    const dialog = screen.getByRole('dialog');

    await user.click(
      within(dialog).getByRole('button', { name: 'Send a new code' })
    );
    expect(
      await within(dialog).findByText('We sent a new code.')
    ).toBeInTheDocument();
    await user.type(
      within(dialog).getByLabelText('Confirmation code'),
      '654321'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Purge staging' })
    );

    expect(confirmEnvironmentPurge).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'purge-2',
      '654321'
    );
  });

  it("says why a code couldn't be sent", async () => {
    vi.mocked(requestEnvironmentPurge).mockRejectedValueOnce(
      new ApiError(
        409,
        'This environment is already being purged. Wait for that to finish.'
      )
    );
    renderSection();
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: /purge an environment/i })
    );
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(
      within(dialog).getByLabelText('Environment'),
      'staging'
    );
    await user.type(
      within(dialog).getByLabelText('Type "staging" to confirm'),
      'staging'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Email me a code' })
    );
    expect(
      await within(dialog).findByText(
        'This environment is already being purged. Wait for that to finish.'
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByLabelText('Confirmation code')
    ).not.toBeInTheDocument();
  });
});
