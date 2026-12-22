import { useState } from 'react';
import { useAuth } from '@/auth';
import { useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';

import Badge from '@/components/Badge';
import Button from '@/components/Button';
import DeleteModal from '@/components/DeleteModal';
import ErrorMessage from '@/components/ErrorMessage';
import SettingsSection from '@/components/SettingsSection';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import Table, { type Column } from '@/components/Table';
import { deleteLookup, getLookups, type Lookup } from '@/api/lookups';
import { getTraceEnvironments, getTraceFilterKeys } from '@/api/traces';
import { isTraceLookups, queryKeys } from '@/api/queryKeys';
import LookupModal from './LookupModal';

// As the API allows: at most 10 metadata keys, one lookup each.
const MAX_LOOKUPS = 10;

export default function LookupsSection() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const queryClient = useQueryClient();

  const [editing, setEditing] = useState<Lookup | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Lookup | null>(null);

  const key = queryKeys.lookups(teamId!, projectSlug!);
  const lookupsQuery = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getLookups(token, teamId!, projectSlug!, signal);
    },
    enabled: !!teamId && !!projectSlug
  });

  const keysQuery = useQuery({
    queryKey: queryKeys.traceFilterKeys(
      teamId!,
      projectSlug!,
      undefined,
      false
    ),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTraceFilterKeys(
        token,
        teamId!,
        projectSlug!,
        false,
        undefined,
        signal
      );
    },
    enabled: editing !== null
  });
  const environmentsQuery = useQuery({
    queryKey: queryKeys.traceEnvironments(
      teamId!,
      projectSlug!,
      undefined,
      false
    ),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTraceEnvironments(
        token,
        teamId!,
        projectSlug!,
        false,
        undefined,
        signal
      );
    },
    enabled: editing !== null
  });

  const showSkeleton = useMinLoadingTime(lookupsQuery.isPending);
  const lookups = lookupsQuery.data ?? [];

  // Traces' lookup buttons come from these.
  const refreshTraces = () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.projectTraces(teamId!, projectSlug!),
      predicate: (q) => isTraceLookups(q.queryKey)
    });

  const saved = (lookup: Lookup) => {
    queryClient.setQueryData(key, (prev: Lookup[] | undefined) => {
      const list = prev ?? [];
      return list.some((l) => l.id === lookup.id)
        ? list.map((l) => (l.id === lookup.id ? lookup : l))
        : [...list, lookup];
    });
    void refreshTraces();
  };

  async function handleDelete(lookup: Lookup) {
    const token = await getToken();
    if (!token) {
      return;
    }
    await deleteLookup(token, teamId!, projectSlug!, lookup.id);
    queryClient.setQueryData(key, (prev: Lookup[] | undefined) =>
      (prev ?? []).filter((l) => l.id !== lookup.id)
    );
    void refreshTraces();
    setDeleting(null);
  }

  const columns: Column<Lookup>[] = [
    { key: 'label', header: 'Button', render: (l) => l.label },
    {
      key: 'metadataKey',
      header: 'Metadata key',
      render: (l) => (
        <span className="font-mono text-xs">
          {l.metadataKey}
          {l.otherKeys.length > 0 && (
            <span className="text-text-muted"> + {l.otherKeys.join(', ')}</span>
          )}
        </span>
      )
    },
    {
      key: 'kind',
      header: 'Type',
      render: (l) => (
        <Badge
          label={l.kind === 'fetch' ? 'Fetch' : 'Link'}
          variant={l.kind === 'fetch' ? 'info' : 'neutral'}
        />
      )
    },
    {
      key: 'portalVisible',
      header: 'Portals',
      render: (l) =>
        l.portalVisible ? (
          'Shown'
        ) : (
          <span className="text-text-muted">Hidden</span>
        )
    },
    {
      key: 'actions',
      header: '',
      shrink: true,
      render: (l) => (
        <div className="flex justify-end gap-3">
          <button
            onClick={() => setEditing(l)}
            className="text-sm text-text-secondary hover:text-text-primary hover:underline"
          >
            Edit
          </button>
          <button
            onClick={() => setDeleting(l)}
            className="text-sm text-danger hover:underline"
          >
            Delete
          </button>
        </div>
      )
    }
  ];

  return (
    <SettingsSection
      title="Lookups"
      subtitle="Buttons on trace metadata that bring up the full record from your own system, so traces only need its ID."
      actions={
        <Button
          variant="secondary"
          size="sm"
          disabled={!lookupsQuery.isSuccess || lookups.length >= MAX_LOOKUPS}
          onClick={() => setEditing('new')}
        >
          <Plus size={14} /> New lookup
        </Button>
      }
    >
      {lookupsQuery.isError ? (
        <ErrorMessage message="Couldn't load this project's lookups." />
      ) : showSkeleton ? (
        <TableSkeleton columns={5} />
      ) : lookups.length === 0 ? (
        <p className="text-sm text-text-muted">
          No lookups yet. Add one to open a record from a trace&apos;s metadata,
          such as a customer from its customer ID.
        </p>
      ) : (
        <Table columns={columns} rows={lookups} rowKey={(l) => l.id} />
      )}

      {editing && (
        <LookupModal
          teamSlug={teamId!}
          projectSlug={projectSlug!}
          lookup={editing === 'new' ? null : editing}
          metadataKeys={keysQuery.data ?? []}
          environments={environmentsQuery.data ?? []}
          onSaved={saved}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <DeleteModal
          title="Delete lookup"
          description={
            <>
              The{' '}
              <span className="font-medium text-text-primary">
                {deleting.label}
              </span>{' '}
              button will be removed from traces with {deleting.metadataKey}.
            </>
          }
          confirmText={deleting.label}
          actionLabel="Delete lookup"
          onConfirm={() => handleDelete(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
    </SettingsSection>
  );
}
