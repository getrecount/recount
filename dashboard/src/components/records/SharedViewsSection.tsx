import { useState } from 'react';
import { useAuth } from '@/auth';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Trash2 } from 'lucide-react';

import Button from '@/components/Button';
import DeleteModal from '@/components/DeleteModal';
import ErrorMessage from '@/components/ErrorMessage';
import Modal from '@/components/Modal';
import SelectField from '@/components/SelectField';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import {
  deleteSharedView,
  getSharedViews,
  scheduleSharedView
} from '@/api/records';
import { formatRelativeTime } from '@/utils/format';
import type { SavedView } from '@/types/record';

// Views shared to a portal, each schedulable as a weekly or monthly PDF summary.

function ScheduleModal({
  teamSlug,
  projectSlug,
  portalId,
  view,
  onClose
}: {
  teamSlug: string;
  projectSlug: string;
  portalId: string;
  view: SavedView;
  onClose: () => void;
}) {
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [cadence, setCadence] = useState<'weekly' | 'monthly'>('monthly');
  const [scheduling, setScheduling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSchedule() {
    setScheduling(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const template = await scheduleSharedView(
        token,
        teamSlug,
        projectSlug,
        portalId,
        view.id,
        cadence
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.reportTemplates(teamSlug, projectSlug)
      });
      navigate({
        to: '/$teamId/$projectSlug/reports/templates/$templateId',
        params: { teamId: teamSlug, projectSlug, templateId: template.id }
      });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't schedule the view. Please try again."
      );
      setScheduling(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Schedule "${view.name}"`}
      description="Creates a report template for this portal: a cover, a summary and this view's records, with every record in the attached CSV. Its members are emailed each report."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={scheduling} onClick={handleSchedule}>
            Create schedule
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <SelectField
          id="schedule-view-cadence"
          label="Every"
          value={cadence}
          onChange={(e) => setCadence(e.target.value as 'weekly' | 'monthly')}
        >
          <option value="monthly">Month, covering the month before</option>
          <option value="weekly">Week, covering the week before</option>
        </SelectField>
        {error && <ErrorMessage message={error} />}
      </div>
    </Modal>
  );
}

export default function SharedViewsSection({
  teamSlug,
  projectSlug,
  portalId
}: {
  teamSlug: string;
  projectSlug: string;
  portalId: string;
}) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [scheduling, setScheduling] = useState<SavedView | null>(null);
  const [deleting, setDeleting] = useState<SavedView | null>(null);
  const viewsQuery = useQuery({
    queryKey: queryKeys.sharedViews(teamSlug, projectSlug, portalId),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getSharedViews(token, teamSlug, projectSlug, portalId, signal);
    }
  });
  const views = viewsQuery.data ?? [];

  async function handleDelete(view: SavedView) {
    const token = await getToken();
    if (!token) {
      return;
    }
    await deleteSharedView(token, teamSlug, projectSlug, portalId, view.id);
    await queryClient.invalidateQueries({
      queryKey: queryKeys.sharedViews(teamSlug, projectSlug, portalId)
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="px-1 text-xs font-medium text-text-muted">Shared views</p>
      {viewsQuery.isError ? (
        <ErrorMessage message="Shared views couldn't be loaded." />
      ) : views.length === 0 ? (
        <p className="px-1 text-sm text-text-muted">
          {viewsQuery.isPending
            ? 'Loading…'
            : 'None yet. Share a view from Records to give everyone in this portal the same columns and filters.'}
        </p>
      ) : (
        <ul className="card divide-y divide-border">
          {views.map((view) => (
            <li
              key={view.id}
              className="flex items-center justify-between gap-4 px-4 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-text-primary">
                  {view.name}
                </p>
                <p className="text-xs text-text-muted">
                  {view.view.columns.length}{' '}
                  {view.view.columns.length === 1 ? 'column' : 'columns'}
                  {view.view.filters.length > 0 &&
                    ` · ${view.view.filters.length} ${view.view.filters.length === 1 ? 'filter' : 'filters'}`}
                  {' · '}updated {formatRelativeTime(view.dateUpdated)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setScheduling(view)}
                >
                  <CalendarClock size={13} />
                  Schedule
                </Button>
                <button
                  type="button"
                  aria-label={`Delete ${view.name}`}
                  onClick={() => setDeleting(view)}
                  className="rounded p-1.5 text-text-muted hover:text-danger"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {scheduling && (
        <ScheduleModal
          teamSlug={teamSlug}
          projectSlug={projectSlug}
          portalId={portalId}
          view={scheduling}
          onClose={() => setScheduling(null)}
        />
      )}
      {deleting && (
        <DeleteModal
          title="Delete shared view"
          description={
            <>
              Members of this portal will no longer see{' '}
              <span className="font-medium text-text-primary">
                {deleting.name}
              </span>
              . Reports already scheduled from it keep their own copy.
            </>
          }
          confirmText={deleting.name}
          actionLabel="Delete"
          onConfirm={() => handleDelete(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  );
}
