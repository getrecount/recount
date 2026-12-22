import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const navigate = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/api/records', () => ({
  deleteSharedView: vi.fn(),
  getSharedViews: vi.fn(),
  scheduleSharedView: vi.fn()
}));

import { getSharedViews, scheduleSharedView } from '@/api/records';
import { ApiError } from '@/api/client';
import type { SavedView } from '@/types/record';
import type { ReportTemplate } from '@/types/report';
import SharedViewsSection from './SharedViewsSection';

const VIEW: SavedView = {
  id: 'view-1',
  owner: null,
  shared: true,
  recordSet: 'set-1',
  name: 'By retailer',
  view: {
    recordSet: 'set-1',
    columns: [{ field: 'retailer' }, { field: 'plan_id' }],
    filters: [{ field: 'retailer', op: 'is', value: 'Initech' }],
    sort: []
  },
  dateCreated: '2026-10-01T00:00:00.000Z',
  dateUpdated: '2026-10-01T00:00:00.000Z'
};

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <SharedViewsSection teamSlug="acme" projectSlug="alpha" portalId="p-1" />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('SharedViewsSection', () => {
  it('lists the portal’s shared views', async () => {
    vi.mocked(getSharedViews).mockResolvedValue([VIEW]);
    renderSection();
    expect(await screen.findByText('By retailer')).toBeInTheDocument();
    expect(screen.getByText(/2 columns · 1 filter/)).toBeInTheDocument();
  });

  it('says where views come from when there are none', async () => {
    vi.mocked(getSharedViews).mockResolvedValue([]);
    renderSection();
    expect(
      await screen.findByText(/Share a view from Records/)
    ).toBeInTheDocument();
  });

  it('schedules a view and opens its template', async () => {
    vi.mocked(getSharedViews).mockResolvedValue([VIEW]);
    vi.mocked(scheduleSharedView).mockResolvedValue({
      id: 'tpl-1'
    } as ReportTemplate);
    renderSection();
    fireEvent.click(await screen.findByText('Schedule'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Every'), {
      target: { value: 'weekly' }
    });
    fireEvent.click(within(dialog).getByText('Create schedule'));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({ templateId: 'tpl-1' })
        })
      )
    );
    expect(scheduleSharedView).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'p-1',
      'view-1',
      'weekly'
    );
  });

  it("says why a schedule couldn't be made", async () => {
    vi.mocked(getSharedViews).mockResolvedValue([VIEW]);
    vi.mocked(scheduleSharedView).mockRejectedValue(
      new ApiError(400, 'A project can have at most 20 report templates')
    );
    renderSection();
    fireEvent.click(await screen.findByText('Schedule'));
    fireEvent.click(await screen.findByText('Create schedule'));
    expect(
      await screen.findByText('A project can have at most 20 report templates')
    ).toBeInTheDocument();
    expect(navigate).not.toHaveBeenCalled();
  });
});
