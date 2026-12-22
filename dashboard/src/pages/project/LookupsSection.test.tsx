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
  default: () => null,
  TableSkeleton: () => null,
  useMinLoadingTime: () => false
}));
vi.mock('@/api/lookups', () => ({
  getLookups: vi.fn(),
  createLookup: vi.fn(),
  updateLookup: vi.fn(),
  deleteLookup: vi.fn(),
  testLookup: vi.fn()
}));
vi.mock('@/api/traces', () => ({
  getTraceFilterKeys: vi.fn().mockResolvedValue(['Customer ID', 'Plan']),
  getTraceEnvironments: vi.fn().mockResolvedValue(['production', 'staging'])
}));

import { API_BASE, ApiError } from '@/api/client';
import {
  createLookup,
  deleteLookup,
  getLookups,
  testLookup,
  updateLookup,
  type Lookup
} from '@/api/lookups';
import { queryKeys } from '@/api/queryKeys';
import LookupsSection from './LookupsSection';

const customer: Lookup = {
  id: 'lookup-1',
  kind: 'fetch',
  label: 'View customer',
  metadataKey: 'Customer ID',
  otherKeys: [],
  url: 'https://api.example.com/recount/customers/{value}',
  portalVisible: false,
  audience: 'rlk_lookup-1',
  environmentUrls: [],
  dateCreated: '2026-12-01T00:00:00Z',
  dateUpdated: '2026-12-01T00:00:00Z'
};

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  render(
    <QueryClientProvider client={client}>
      <LookupsSection />
    </QueryClientProvider>
  );
  return client;
}

async function fillIn(
  user: ReturnType<typeof userEvent.setup>,
  dialog: HTMLElement,
  values: { key: string; label: string; url: string }
) {
  await user.type(within(dialog).getByLabelText('Metadata key'), values.key);
  await user.type(within(dialog).getByLabelText('Button label'), values.label);
  const url = within(dialog).getByRole('textbox', { name: /endpoint|url/i });
  await user.type(url, values.url.replace(/[{[]/g, '$&$&'));
}

describe('LookupsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getLookups).mockResolvedValue([customer]);
  });

  it('lists the lookups', async () => {
    renderSection();
    const row = (await screen.findByText('View customer')).closest('tr')!;
    expect(within(row).getByText('Customer ID')).toBeInTheDocument();
    expect(within(row).getByText('Fetch')).toBeInTheDocument();
    expect(within(row).getByText('Hidden')).toBeInTheDocument();
  });

  it('says how to start when there are none', async () => {
    vi.mocked(getLookups).mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText(/no lookups yet/i)).toBeInTheDocument();
  });

  it('stays open on a new fetch lookup, with how to check its requests', async () => {
    const user = userEvent.setup();
    vi.mocked(getLookups).mockResolvedValue([]);
    vi.mocked(createLookup).mockResolvedValue(customer);
    renderSection();

    await user.click(
      await screen.findByRole('button', { name: /new lookup/i })
    );
    const dialog = screen.getByRole('dialog');
    await fillIn(user, dialog, {
      key: 'Customer ID',
      label: 'View customer',
      url: customer.url
    });
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    expect(createLookup).toHaveBeenCalledWith('token', 'acme', 'alpha', {
      kind: 'fetch',
      label: 'View customer',
      metadataKey: 'Customer ID',
      otherKeys: [],
      url: customer.url,
      portalVisible: false,
      environmentUrls: []
    });
    expect(await within(dialog).findByText('rlk_lookup-1')).toBeVisible();
    expect(
      within(dialog).getByText(`${API_BASE}/.well-known/jwks.json`)
    ).toBeVisible();
    // And it's in the list behind.
    expect(screen.getAllByText('View customer').length).toBeGreaterThan(0);
  });

  it('closes on a new link lookup', async () => {
    const user = userEvent.setup();
    vi.mocked(getLookups).mockResolvedValue([]);
    vi.mocked(createLookup).mockResolvedValue({
      ...customer,
      kind: 'link',
      url: 'https://admin.example.com/c/{value}'
    });
    renderSection();

    await user.click(
      await screen.findByRole('button', { name: /new lookup/i })
    );
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByLabelText('Open a link'));
    await fillIn(user, dialog, {
      key: 'Customer ID',
      label: 'Open customer',
      url: 'https://admin.example.com/c/{value}'
    });
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    expect(createLookup).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      expect.objectContaining({
        kind: 'link',
        url: 'https://admin.example.com/c/{value}'
      })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it("shows why the API wouldn't save it", async () => {
    const user = userEvent.setup();
    vi.mocked(getLookups).mockResolvedValue([]);
    vi.mocked(createLookup).mockRejectedValue(
      new ApiError(400, 'Use a public address')
    );
    renderSection();

    await user.click(
      await screen.findByRole('button', { name: /new lookup/i })
    );
    const dialog = screen.getByRole('dialog');
    await fillIn(user, dialog, {
      key: 'Customer ID',
      label: 'View customer',
      url: 'https://10.0.0.1/x'
    });
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(
      await within(dialog).findByText('Use a public address')
    ).toBeInTheDocument();
  });

  it('saves changes to one', async () => {
    const user = userEvent.setup();
    vi.mocked(updateLookup).mockResolvedValue({
      ...customer,
      portalVisible: true
    });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    const save = within(dialog).getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    await user.click(within(dialog).getByLabelText('Show to portal members'));
    await user.click(save);

    expect(updateLookup).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'lookup-1',
      expect.objectContaining({ portalVisible: true })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('Shown')).toBeInTheDocument();
  });

  it('tests one against a recent trace', async () => {
    const user = userEvent.setup();
    vi.mocked(testLookup).mockResolvedValue({
      trace: {
        id: 'trace-1',
        name: 'Signup',
        dateCreated: new Date().toISOString()
      },
      result: {
        status: 'ok',
        title: null,
        url: null,
        sections: [{ label: null, fields: [{ label: 'Tier', value: 'Gold' }] }],
        raw: {},
        durationMs: 40
      }
    });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: 'Send a test' })
    );
    expect(
      await within(dialog).findByText('Worked in 40 ms: 1 field in 1 section.')
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/Tried with Signup/)).toBeInTheDocument();
  });

  it('says when there is no trace to test with', async () => {
    const user = userEvent.setup();
    vi.mocked(testLookup).mockResolvedValue({ trace: null, result: null });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: 'Send a test' })
    );
    expect(
      await within(dialog).findByText(
        'No trace in the last 30 days has a Customer ID to test with.'
      )
    ).toBeInTheDocument();
  });

  it('says when no trace has every key it sends to test with', async () => {
    const user = userEvent.setup();
    vi.mocked(getLookups).mockResolvedValue([
      { ...customer, otherKeys: ['Customer code'] }
    ]);
    vi.mocked(testLookup).mockResolvedValue({ trace: null, result: null });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: 'Send a test' })
    );
    expect(
      await within(dialog).findByText(
        'No trace in the last 30 days has a value for Customer ID and Customer code to test with.'
      )
    ).toBeInTheDocument();
  });

  it('gives an environment a URL of its own', async () => {
    const user = userEvent.setup();
    const stagingUrl = 'https://staging.example.com/c/{value}';
    vi.mocked(updateLookup).mockResolvedValue({
      ...customer,
      environmentUrls: [
        {
          id: 'url-1',
          environment: 'staging',
          url: stagingUrl,
          audience: 'rlk_url-1'
        }
      ]
    });
    vi.mocked(testLookup).mockResolvedValue({ trace: null, result: null });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: 'Add an environment' })
    );
    await user.type(within(dialog).getByLabelText('Environment'), 'staging');
    await user.type(
      within(dialog).getByLabelText('URL for staging'),
      stagingUrl.replace(/[{[]/g, '$&$&')
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(updateLookup).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'lookup-1',
      expect.objectContaining({
        environmentUrls: [{ environment: 'staging', url: stagingUrl }]
      })
    );
    // Open still, on the new URL's audience, to set its endpoint up with.
    const staging = await within(dialog).findByRole('region', {
      name: 'staging'
    });
    expect(within(staging).getByText('rlk_url-1')).toBeVisible();
    expect(
      within(dialog).getByRole('region', { name: 'Other environments' })
    ).toHaveTextContent('rlk_lookup-1');

    await user.click(
      within(staging).getByRole('button', { name: 'Send a test' })
    );
    expect(testLookup).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'lookup-1',
      'staging'
    );
    expect(
      await within(staging).findByText(
        'No trace from staging in the last 30 days has a Customer ID to test with.'
      )
    ).toBeInTheDocument();

    // The lookup's own URL is now for the rest.
    const others = within(dialog).getByRole('region', {
      name: 'Other environments'
    });
    await user.click(
      within(others).getByRole('button', { name: 'Send a test' })
    );
    expect(testLookup).toHaveBeenLastCalledWith(
      'token',
      'acme',
      'alpha',
      'lookup-1',
      undefined
    );
    expect(
      await within(others).findByText(
        'No trace from other environments in the last 30 days has a Customer ID to test with.'
      )
    ).toBeInTheDocument();
  });

  it('sends other keys with the value', async () => {
    const user = userEvent.setup();
    vi.mocked(updateLookup).mockResolvedValue({
      ...customer,
      otherKeys: ['Customer code']
    });
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add a key' }));
    await user.type(
      within(dialog).getByLabelText('Other key'),
      'Customer code'
    );
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(updateLookup).toHaveBeenCalledWith(
        'token',
        'acme',
        'alpha',
        'lookup-1',
        expect.objectContaining({ otherKeys: ['Customer code'] })
      )
    );
  });

  it("won't send a key twice", async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add a key' }));
    await user.type(within(dialog).getByLabelText('Other key'), 'Customer ID');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      await within(dialog).findByText('Customer ID is sent more than once')
    ).toBeInTheDocument();
    expect(updateLookup).not.toHaveBeenCalled();

    // Removing it ends the clash.
    await user.click(
      within(dialog).getByRole('button', { name: 'Stop sending Customer ID' })
    );
    await waitFor(() =>
      expect(
        within(dialog).queryByText('Customer ID is sent more than once')
      ).toBeNull()
    );
  });

  it('allows one URL per environment', async () => {
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = screen.getByRole('dialog');
    const add = within(dialog).getByRole('button', {
      name: 'Add an environment'
    });
    await user.click(add);
    await user.click(add);
    const [one, two] = within(dialog).getAllByLabelText('Environment');
    await user.type(one, 'staging');
    await user.type(two, 'staging');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(
      await within(dialog).findAllByText(
        "There's more than one URL for staging"
      )
    ).toHaveLength(2);
    expect(updateLookup).not.toHaveBeenCalled();

    // Changing either one ends the clash for both.
    await user.clear(two);
    await user.type(two, 'qa');
    expect(
      within(dialog).queryByText("There's more than one URL for staging")
    ).toBeNull();

    // As does removing either.
    await user.clear(two);
    await user.type(two, 'staging');
    expect(
      within(dialog).getAllByText("There's more than one URL for staging")
    ).toHaveLength(2);
    await user.click(
      within(dialog).getAllByRole('button', { name: 'Remove environment' })[1]
    );
    await waitFor(() =>
      expect(
        within(dialog).queryByText("There's more than one URL for staging")
      ).toBeNull()
    );
  });

  it('deletes one once confirmed', async () => {
    const user = userEvent.setup();
    vi.mocked(deleteLookup).mockResolvedValue(undefined);
    const client = renderSection();
    const buttons = queryKeys.traceLookups(
      'acme',
      'alpha',
      undefined,
      't1',
      false
    );
    const trace = queryKeys.trace('acme', 'alpha', undefined, 't1', false);
    client.setQueryData(buttons, []);
    client.setQueryData(trace, {});

    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog');
    await user.type(
      within(dialog).getByLabelText('Type "View customer" to confirm'),
      'View customer'
    );
    await user.click(
      within(dialog).getByRole('button', { name: 'Delete lookup' })
    );

    expect(deleteLookup).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'lookup-1'
    );
    expect(await screen.findByText(/no lookups yet/i)).toBeInTheDocument();
    // Its buttons are asked for again; the rest of it isn't.
    expect(client.getQueryState(buttons)?.isInvalidated).toBe(true);
    expect(client.getQueryState(trace)?.isInvalidated).toBe(false);
  });

  it("says when the lookups couldn't be loaded", async () => {
    vi.mocked(getLookups).mockRejectedValue(new Error('down'));
    renderSection();
    expect(
      await screen.findByText("Couldn't load this project's lookups.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/no lookups yet/i)).toBeNull();
    expect(screen.getByRole('button', { name: /new lookup/i })).toBeDisabled();
  });

  it('offers no more once a project has ten', async () => {
    vi.mocked(getLookups).mockResolvedValue(
      Array.from({ length: 10 }, (_, i) => ({
        ...customer,
        id: `lookup-${i}`,
        metadataKey: `Key ${i}`
      }))
    );
    renderSection();
    await screen.findAllByText('View customer');
    expect(screen.getByRole('button', { name: /new lookup/i })).toBeDisabled();
  });
});
