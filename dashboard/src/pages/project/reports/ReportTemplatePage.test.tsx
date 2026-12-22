import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const navigate = vi.hoisted(() => vi.fn());
const search = vi.hoisted(() => ({}) as { restore?: number });
vi.mock('@tanstack/react-router', () => ({
  useSearch: () => search,
  useParams: () => ({
    teamId: 'acme',
    projectSlug: 'alpha',
    templateId: 'tpl-1'
  }),
  useNavigate: () => navigate,
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>
}));
vi.mock('@/auth', () => ({
  useAuth: () => ({ getToken: vi.fn().mockResolvedValue('token') })
}));
vi.mock('@/components/Skeleton', () => ({
  default: () => null,
  useMinLoadingTime: (loading: boolean) => loading
}));
const feature = vi.hoisted(() => ({
  enabled: true,
  scheduling: true,
  retention: ['90d', '6m', '1y', '2y'],
  loading: false,
  error: false
}));
vi.mock('@/hooks/useReportsFeature', () => ({
  useReportsFeature: () => feature
}));
vi.mock('@/api/reports', () => ({
  getReportTemplate: vi.fn(),
  getReportTemplateVersion: vi.fn(),
  getReportTemplateVersions: vi.fn(),
  getReports: vi.fn(),
  updateReportTemplate: vi.fn(),
  generateReport: vi.fn(),
  duplicateReportTemplate: vi.fn(),
  deleteReportTemplate: vi.fn(),
  getRetainedReports: vi.fn(async () => ({
    count: 3,
    keptForever: false,
    latestExpiry: '2027-10-01T00:00:00.000Z'
  })),
  getReportPortals: vi.fn(async () => [
    { id: 'portal-acme', name: 'Acme Corp' },
    { id: 'portal-globex', name: 'Globex' }
  ])
}));

const team = vi.hoisted(() => ({ myRole: 'admin' as string | null }));
vi.mock('@/contexts/TeamContext', () => ({ useTeam: () => team }));
vi.mock('@/api/teams', () => ({
  getTeamMembers: vi.fn(async () => [
    {
      id: 'user-ada',
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
      role: 'admin',
      status: 'active'
    },
    {
      id: 'invite-bob',
      firstName: null,
      lastName: null,
      email: 'bob@example.com',
      role: 'member',
      status: 'pending'
    }
  ])
}));

import {
  deleteReportTemplate,
  duplicateReportTemplate,
  generateReport,
  getReportTemplate,
  getReportTemplateVersion,
  getReportTemplateVersions,
  getReports,
  updateReportTemplate
} from '@/api/reports';
import { ApiError } from '@/api/client';
import ReportTemplatePage from './ReportTemplatePage';
import type { ReportTemplate, ReportTemplateVersion } from '@/types/report';

const template: ReportTemplate = {
  id: 'tpl-1',
  name: 'Monthly health',
  description: 'Is it working?',
  portals: [],
  allPortals: false,
  scheduled: false,
  recipients: {},
  retention: '1y',
  version: 1,
  dateCreated: '2026-09-01T00:00:00Z',
  dateUpdated: '2026-09-01T00:00:00Z',
  definition: {
    scope: [],
    period: { kind: 'previous_month' },
    blocks: [
      {
        id: 'headline',
        type: 'kpis',
        tiles: [
          { series: { aggregate: 'count' } },
          {
            series: {
              aggregate: 'error_rate',
              thresholds: { direction: 'above', warn: 0.01, critical: 0.05 }
            }
          }
        ]
      }
    ]
  }
};

function renderPage() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } }
  });
  return render(
    <QueryClientProvider client={client}>
      <ReportTemplatePage />
    </QueryClientProvider>
  );
}

// Version 1 had a cover and the previous week; version 2 is the template.
const versions: ReportTemplateVersion[] = [
  {
    version: 2,
    current: true,
    definition: template.definition,
    createdByName: 'Ada Lovelace',
    dateCreated: '2026-09-02T00:00:00Z',
    reportCount: 3
  },
  {
    version: 1,
    current: false,
    definition: {
      scope: [],
      period: { kind: 'previous_week' },
      blocks: [{ id: 'cover', type: 'cover', title: 'Weekly' }]
    },
    createdByName: null,
    dateCreated: '2026-09-01T00:00:00Z',
    reportCount: 1
  }
];

function mockVersions(list: ReportTemplateVersion[]) {
  vi.mocked(getReportTemplateVersions).mockResolvedValue({
    versions: list,
    previousDefinition: null,
    next: null
  });
  vi.mocked(getReportTemplateVersion).mockImplementation(
    async (_t, _team, _proj, _id, n) => {
      const found = list.find((v) => v.version === n);
      if (!found) {
        throw new ApiError(404, 'Template version not found');
      }
      return found;
    }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  delete search.restore;
  mockVersions(versions);
  team.myRole = 'admin';
  feature.scheduling = true;
  feature.retention = ['90d', '6m', '1y', '2y'];
  let saved = template;
  vi.mocked(getReportTemplate).mockImplementation(async () => saved);
  vi.mocked(getReports).mockResolvedValue([]);
  vi.mocked(updateReportTemplate).mockImplementation(
    async (_t, _team, _proj, _id, update) => {
      saved = {
        ...saved,
        ...update,
        version: saved.version + 1,
        dateUpdated: new Date().toISOString()
      } as ReportTemplate;
      return saved;
    }
  );
});

describe('ReportTemplatePage', () => {
  it('shows thresholds in the units people think in', async () => {
    renderPage();
    expect(await screen.findByLabelText('Failure rate warning')).toHaveValue(
      '1'
    );
    expect(screen.getByLabelText('Failure rate critical')).toHaveValue('5');
    expect(screen.getByLabelText('Runs warning')).toHaveValue('');
  });

  it('saves edited thresholds, period and filters as a definition', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText('Failure rate critical'), {
      target: { value: '10' }
    });
    fireEvent.change(screen.getByLabelText('Runs warning'), {
      target: { value: '100' }
    });
    fireEvent.change(screen.getByLabelText('Period'), {
      target: { value: 'previous_week' }
    });
    fireEvent.click(screen.getByText('Add filter'));
    fireEvent.change(screen.getByLabelText('Filter value'), {
      target: { value: 'Invoice processing' }
    });
    fireEvent.click(screen.getByText('Save changes'));

    await waitFor(() => expect(updateReportTemplate).toHaveBeenCalled());
    const update = vi.mocked(updateReportTemplate).mock.calls[0][4];
    expect(update.definition?.period).toEqual({ kind: 'previous_week' });
    expect(update.definition?.scope).toEqual([
      { field: 'name', op: 'is', value: 'Invoice processing' }
    ]);
    const kpis = update.definition?.blocks[0];
    expect(kpis?.type === 'kpis' && kpis.tiles[1].series.thresholds).toEqual({
      direction: 'above',
      warn: 0.01,
      critical: 0.1
    });
    expect(kpis?.type === 'kpis' && kpis.tiles[0].series.thresholds).toEqual({
      direction: 'above',
      warn: 100,
      critical: undefined
    });
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('clears a threshold when both levels are emptied', async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText('Failure rate warning'), {
      target: { value: '' }
    });
    fireEvent.change(screen.getByLabelText('Failure rate critical'), {
      target: { value: '' }
    });
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(updateReportTemplate).toHaveBeenCalled());
    const kpis =
      vi.mocked(updateReportTemplate).mock.calls[0][4].definition?.blocks[0];
    expect(kpis?.type === 'kpis' && kpis.tiles[1].series.thresholds).toBe(
      undefined
    );
  });

  it("won't save a period the API would refuse", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText('Period'), {
      target: { value: 'custom' }
    });
    fireEvent.change(screen.getByLabelText('From'), {
      target: { value: '2026-09-30' }
    });
    fireEvent.change(screen.getByLabelText('To'), {
      target: { value: '2026-09-01' }
    });
    expect(
      screen.getByText('The period must end after it starts.')
    ).toBeInTheDocument();
    expect(screen.getByText('Save changes').closest('button')).toBeDisabled();
  });

  it("says why a report can't be generated yet", async () => {
    vi.mocked(generateReport).mockRejectedValue(
      new ApiError(
        409,
        'The data for 2026-09-30 is still being summarised. Try again in an hour.'
      )
    );
    renderPage();
    fireEvent.click(await screen.findByText('Generate report'));
    expect(
      await screen.findByText(/still being summarised/)
    ).toBeInTheDocument();
  });

  it('scopes the template to chosen portals, saying what that changes', async () => {
    renderPage();
    expect(await screen.findByLabelText('The team only')).toBeChecked();
    expect(
      screen.getByText('Reports are seen by team members only.')
    ).toBeInTheDocument();

    fireEvent.click(await screen.findByLabelText('Chosen portals'));
    expect(
      screen.getByText(/Each portal gets its own report from now on/)
    ).toBeInTheDocument();
    // The first portal is chosen to start with; add another.
    expect(screen.getByLabelText('Acme Corp')).toBeChecked();
    fireEvent.click(screen.getByLabelText('Globex'));
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(updateReportTemplate).toHaveBeenCalled());
    expect(vi.mocked(updateReportTemplate).mock.calls[0][4]).toMatchObject({
      portals: ['portal-acme', 'portal-globex'],
      allPortals: false
    });
  });

  it('is for every portal, including ones added later', async () => {
    renderPage();
    fireEvent.click(
      await screen.findByLabelText('Every portal, including ones added later')
    );
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(updateReportTemplate).toHaveBeenCalled());
    expect(vi.mocked(updateReportTemplate).mock.calls[0][4]).toMatchObject({
      portals: [],
      allPortals: true
    });
  });

  it('makes a scoped template team-only again', async () => {
    vi.mocked(getReportTemplate).mockResolvedValue({
      ...template,
      portals: [{ id: 'portal-acme', name: 'Acme Corp' }]
    });
    renderPage();
    expect(await screen.findByLabelText('Chosen portals')).toBeChecked();
    fireEvent.click(screen.getByLabelText('The team only'));
    fireEvent.click(screen.getByText('Save changes'));
    await waitFor(() => expect(updateReportTemplate).toHaveBeenCalled());
    expect(vi.mocked(updateReportTemplate).mock.calls[0][4]).toMatchObject({
      portals: [],
      allPortals: false
    });
  });

  it('duplicates the template and opens the copy', async () => {
    vi.mocked(duplicateReportTemplate).mockResolvedValue({
      ...template,
      id: 'tpl-2',
      name: 'Monthly health (copy)'
    });
    renderPage();
    fireEvent.click(await screen.findByText('Duplicate'));
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: '/$teamId/$projectSlug/reports/templates/$templateId',
        params: { teamId: 'acme', projectSlug: 'alpha', templateId: 'tpl-2' }
      })
    );
    expect(duplicateReportTemplate).toHaveBeenCalledWith(
      'token',
      'acme',
      'alpha',
      'tpl-1'
    );
  });

  describe('schedule', () => {
    it('sends a monthly template on the 1st, to the team members chosen', async () => {
      renderPage();
      fireEvent.click(await screen.findByLabelText('Send on a schedule'));
      expect(screen.getByText(/On the 1st of every month/)).toBeInTheDocument();
      // Invited, not yet a member: not offered.
      expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument();
      fireEvent.click(await screen.findByLabelText(/Ada Lovelace/));
      fireEvent.click(screen.getByText('Save changes'));

      await waitFor(() => expect(updateReportTemplate).toHaveBeenCalled());
      const update = vi.mocked(updateReportTemplate).mock.calls[0][4];
      expect(update.scheduled).toBe(true);
      expect(update.recipients).toEqual({
        portalMembers: false,
        teamMembers: ['user-ada']
      });
    });

    it("offers the portal's members for a portal's template", async () => {
      vi.mocked(getReportTemplate).mockResolvedValue({
        ...template,
        portals: [{ id: 'portal-acme', name: 'Acme Corp' }],
        scheduled: true,
        recipients: { portalMembers: true, teamMembers: [] }
      });
      renderPage();
      expect(
        await screen.findByLabelText('Everyone invited to the Acme Corp portal')
      ).toBeChecked();
    });

    it("offers each portal's members their own report", async () => {
      vi.mocked(getReportTemplate).mockResolvedValue({
        ...template,
        portals: [
          { id: 'portal-acme', name: 'Acme Corp' },
          { id: 'portal-globex', name: 'Globex' }
        ],
        scheduled: true,
        recipients: { portalMembers: true, teamMembers: [] }
      });
      renderPage();
      expect(
        await screen.findByLabelText(
          "Everyone invited to each portal (Acme Corp and Globex), sent their own portal's report"
        )
      ).toBeChecked();
    });

    it("can't be turned on for a rolling period, and turns off when the period changes to one", async () => {
      vi.mocked(getReportTemplate).mockResolvedValue({
        ...template,
        scheduled: true
      });
      renderPage();
      const toggle = await screen.findByLabelText('Send on a schedule');
      expect(toggle).toBeChecked();
      fireEvent.change(screen.getByLabelText('Period'), {
        target: { value: 'last_n_days' }
      });
      expect(toggle).not.toBeChecked();
      expect(toggle).toBeDisabled();
      expect(
        screen.getByText(
          /Only templates for the previous week or previous month/
        )
      ).toBeInTheDocument();
    });

    it('says when nobody will be emailed', async () => {
      vi.mocked(getReportTemplate).mockResolvedValue({
        ...template,
        scheduled: true
      });
      renderPage();
      expect(await screen.findByText(/Nobody is emailed/)).toBeInTheDocument();
    });

    it('counts nobody who has left the team as a recipient', async () => {
      vi.mocked(getReportTemplate).mockResolvedValue({
        ...template,
        scheduled: true,
        recipients: { portalMembers: false, teamMembers: ['user-gone'] }
      });
      renderPage();
      expect(await screen.findByLabelText(/Ada Lovelace/)).not.toBeChecked();
      expect(screen.getByText(/Nobody is emailed/)).toBeInTheDocument();
    });
  });

  describe('for a team without scheduling, keeping reports 6 months', () => {
    beforeEach(() => {
      feature.scheduling = false;
      feature.retention = ['90d', '6m'];
    });

    it("can't be scheduled, and says why", async () => {
      renderPage();
      expect(await screen.findByLabelText('Send on a schedule')).toBeDisabled();
      expect(
        screen.getByText("Your team doesn't have scheduled reports.")
      ).toBeInTheDocument();
    });

    it('shows a schedule set up before as paused, and lets it be turned off', async () => {
      vi.mocked(getReportTemplate).mockResolvedValue({
        ...template,
        scheduled: true
      });
      renderPage();
      const toggle = await screen.findByLabelText('Send on a schedule');
      expect(toggle).toBeEnabled();
      expect(screen.getByText(/^Paused:/)).toBeInTheDocument();
      fireEvent.click(toggle);
      expect(toggle).not.toBeChecked();
    });

    it('offers retention up to 6 months, marking the rest not available', async () => {
      renderPage();
      await screen.findByLabelText('Keep reports for');
      expect(screen.getByRole('option', { name: '6 months' })).toBeEnabled();
      expect(
        screen.getByRole('option', { name: '2 years (not available)' })
      ).toBeDisabled();
      expect(
        screen.getByRole('option', { name: '7 years (not available)' })
      ).toBeDisabled();
    });

    it('keeps a longer retention set up before selectable', async () => {
      vi.mocked(getReportTemplate).mockResolvedValue({
        ...template,
        retention: '2y'
      });
      renderPage();
      expect(await screen.findByLabelText('Keep reports for')).toHaveValue(
        '2y'
      );
      expect(
        screen.getByRole('option', { name: '2 years (not available)' })
      ).toBeEnabled();
      expect(
        screen.getByRole('option', { name: '1 year (not available)' })
      ).toBeDisabled();
    });
  });

  describe('history', () => {
    it('lists each version against the one before it, and opens one', async () => {
      renderPage();
      expect(
        await screen.findByText(
          'Period changed · 1 block added · 1 block removed'
        )
      ).toBeInTheDocument();
      expect(screen.getByText('Created')).toBeInTheDocument();
      expect(screen.getByText('3 reports')).toBeInTheDocument();
      expect(screen.getByText(/A former team member/)).toBeInTheDocument();

      fireEvent.click(screen.getByText('v1'));
      expect(navigate).toHaveBeenCalledWith(
        expect.objectContaining({
          to: '/$teamId/$projectSlug/reports/templates/$templateId/versions/$version',
          params: expect.objectContaining({ version: '1' })
        })
      );
    });

    it('shows older versions a page at a time, each against the one before', async () => {
      const older = (version: number, days: number) => ({
        ...versions[1],
        version,
        definition: {
          ...versions[1].definition,
          period: { kind: 'last_n_days' as const, days }
        }
      });
      vi.mocked(getReportTemplateVersions).mockImplementation(
        async (_t, _team, _proj, _id, opts) =>
          opts?.before === undefined
            ? {
                versions: [versions[0]],
                // Version 1, before the page's oldest.
                previousDefinition: older(1, 7).definition,
                next: 2
              }
            : { versions: [older(1, 7)], previousDefinition: null, next: null }
      );
      renderPage();
      // Version 2 against version 1, though version 1 isn't shown yet.
      expect(
        await screen.findByText(
          'Period changed · 1 block added · 1 block removed'
        )
      ).toBeInTheDocument();
      expect(screen.queryByText('v1')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Show older versions'));
      expect(await screen.findByText('v1')).toBeInTheDocument();
      expect(getReportTemplateVersions).toHaveBeenLastCalledWith(
        'token',
        'acme',
        'alpha',
        'tpl-1',
        expect.objectContaining({ before: 2 })
      );
      expect(screen.getByText('Created')).toBeInTheDocument();
      expect(screen.queryByText('Show older versions')).not.toBeInTheDocument();
    });

    it('loads a version into the editor, unsaved, and saves it as a new version', async () => {
      search.restore = 1;
      renderPage();
      expect(
        await screen.findByText(/What version 1 reported/)
      ).toBeInTheDocument();
      // The URL drops it, so a reload doesn't load it again.
      expect(navigate).toHaveBeenCalledWith(
        expect.objectContaining({ search: {}, replace: true })
      );
      expect(screen.getByLabelText('Period')).toHaveValue('previous_week');

      fireEvent.click(screen.getByText('Save changes'));
      await waitFor(() => expect(updateReportTemplate).toHaveBeenCalled());
      const update = vi.mocked(updateReportTemplate).mock.calls[0][4];
      expect(update.definition).toEqual(versions[1].definition);
      await waitFor(() =>
        expect(
          screen.queryByText(/What version 1 reported/)
        ).not.toBeInTheDocument()
      );
    });

    it("won't open a version while there are unsaved changes", async () => {
      renderPage();
      fireEvent.change(await screen.findByLabelText('Name'), {
        target: { value: 'Client health' }
      });
      const row = screen.getByText('v1').closest('button')!;
      expect(row).toBeDisabled();
      expect(row).toHaveAttribute('title', 'Save your changes first');
    });

    it('turns the schedule off for a loaded period that has none', async () => {
      vi.mocked(getReportTemplate).mockResolvedValue({
        ...template,
        scheduled: true,
        recipients: { portalMembers: false, teamMembers: ['user-ada'] }
      });
      mockVersions([
        versions[0],
        {
          ...versions[1],
          definition: {
            ...versions[1].definition,
            period: { kind: 'last_n_days', days: 7 }
          }
        }
      ]);
      search.restore = 1;
      renderPage();
      await screen.findByText(/What version 1 reported/);
      fireEvent.click(screen.getByText('Save changes'));
      await waitFor(() => expect(updateReportTemplate).toHaveBeenCalled());
      expect(vi.mocked(updateReportTemplate).mock.calls[0][4]).toMatchObject({
        scheduled: false,
        definition: { period: { kind: 'last_n_days', days: 7 } }
      });
    });

    it.each([
      [
        'the current version',
        2,
        "Version 2 reports the same as the current version, so there's nothing to load."
      ],
      [
        'an earlier version that reads the same',
        1,
        "Version 1 reports the same as the current version, so there's nothing to load."
      ],
      [
        'a version there is none of',
        9,
        'This template has no version 9 to load.'
      ]
    ])(
      'loads nothing for %s, says so, and drops it from the URL',
      async (_, n, notice) => {
        mockVersions([
          versions[0],
          { ...versions[1], definition: template.definition }
        ]);
        search.restore = n;
        renderPage();
        expect(await screen.findByText(notice)).toBeInTheDocument();
        expect(navigate).toHaveBeenCalledWith(
          expect.objectContaining({ search: {}, replace: true })
        );
        expect(screen.getByText('Save changes')).toBeDisabled();

        // Gone once dismissed.
        fireEvent.click(screen.getByText('Dismiss'));
        expect(screen.queryByText(notice)).not.toBeInTheDocument();
      }
    );

    it("says when a version couldn't be loaded, not that there's none", async () => {
      vi.mocked(getReportTemplateVersion).mockRejectedValue(
        new ApiError(500, 'Internal error')
      );
      search.restore = 1;
      renderPage();
      // Retried first: only a missing version isn't.
      expect(
        await screen.findByText(
          "Version 1 couldn't be loaded. Open it from History to try again.",
          undefined,
          { timeout: 3000 }
        )
      ).toBeInTheDocument();
      expect(getReportTemplateVersion).toHaveBeenCalledTimes(2);
    });

    it("doesn't ask again for a version there's none of", async () => {
      search.restore = 9;
      renderPage();
      await screen.findByText('This template has no version 9 to load.');
      expect(getReportTemplateVersion).toHaveBeenCalledTimes(1);
    });

    it("drops a notice that nothing was loaded once there's an edit", async () => {
      search.restore = 2;
      renderPage();
      await screen.findByText(/nothing to load/);
      fireEvent.change(screen.getByLabelText('Name'), {
        target: { value: 'Client health' }
      });
      expect(screen.queryByText(/nothing to load/)).not.toBeInTheDocument();
    });

    it('discards a loaded version', async () => {
      search.restore = 1;
      renderPage();
      fireEvent.click(await screen.findByText('discard them'));
      expect(screen.getByLabelText('Period')).toHaveValue('previous_month');
      expect(screen.getByText('Save changes')).toBeDisabled();
    });
  });

  describe('deleting', () => {
    async function openDelete() {
      renderPage();
      fireEvent.click(
        await screen.findByRole('button', { name: 'Delete template' })
      );
      return screen.findByText(/Its 3 reports stay available/);
    }

    it('says its reports stay, and until when', async () => {
      expect((await openDelete()).textContent).toContain(
        'the last until 1 Oct 2027'
      );
    });

    it('keeps its reports unless an admin chooses to delete them', async () => {
      await openDelete();
      fireEvent.change(screen.getByPlaceholderText('Monthly health'), {
        target: { value: 'Monthly health' }
      });
      fireEvent.click(screen.getByLabelText(/Also delete its 3 reports/));
      expect(
        screen.getByText('Its 3 reports will be deleted too.')
      ).toBeInTheDocument();
      fireEvent.click(
        screen.getAllByRole('button', { name: 'Delete' }).at(-1)!
      );
      await waitFor(() =>
        expect(deleteReportTemplate).toHaveBeenCalledWith(
          'token',
          'acme',
          'alpha',
          'tpl-1',
          { deleteReports: true }
        )
      );
    });

    it("doesn't offer deleting its reports to a member who isn't an admin", async () => {
      team.myRole = 'member';
      await openDelete();
      expect(
        screen.queryByLabelText(/Also delete its 3 reports/)
      ).not.toBeInTheDocument();
    });
  });
});
