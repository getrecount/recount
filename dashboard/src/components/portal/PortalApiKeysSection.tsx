import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';

import { useAuth } from '@/auth';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import {
  createPortalApiKey,
  getPortalApiKeys,
  revokePortalApiKey,
  type CreatedPortalApiKey,
  type PortalApiKey
} from '@/api/portalApiKeys';
import Button from '@/components/Button';
import CopyButton from '@/components/CopyButton';
import DeleteModal from '@/components/DeleteModal';
import ErrorMessage from '@/components/ErrorMessage';
import FormField from '@/components/FormField';
import Modal from '@/components/Modal';
import PortalDetailSection, {
  SectionEmpty
} from '@/components/portals/PortalDetailSection';
import { TableSkeleton } from '@/components/Skeleton';
import Table, { type Column } from '@/components/Table';
import { DOCS_URL } from '@/config';
import { formatRelativeTime } from '@/utils/format';

type Fields = { name: string };

// Keys to the Portal API, for teams building their own portal front end.
export default function PortalApiKeysSection({
  teamSlug,
  portalId
}: {
  teamSlug: string;
  portalId: string;
}) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = queryKeys.portalApiKeys(teamSlug, portalId);

  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedPortalApiKey | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<PortalApiKey | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isValid }
  } = useForm<Fields>({ mode: 'onChange', defaultValues: { name: '' } });

  async function token(): Promise<string> {
    const t = await getToken();
    if (!t) {
      throw new Error('Not authenticated');
    }
    return t;
  }

  const keysQuery = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      getPortalApiKeys(await token(), teamSlug, portalId, signal)
  });
  const keys = keysQuery.data ?? [];

  const onCreate = handleSubmit(async ({ name }) => {
    setCreating(true);
    setCreateError(null);
    try {
      const key = await createPortalApiKey(
        await token(),
        teamSlug,
        portalId,
        name.trim()
      );
      // Only the dialog holds the secret, until it's closed.
      const listed: PortalApiKey = {
        id: key.id,
        name: key.name,
        dateCreated: key.dateCreated,
        lastUsed: key.lastUsed,
        createdByName: key.createdByName
      };
      queryClient.setQueryData(queryKey, (prev: PortalApiKey[] | undefined) => [
        ...(prev ?? []),
        listed
      ]);
      setCreated(key);
      reset();
    } catch (err) {
      setCreateError(
        err instanceof ApiError
          ? err.message
          : "The key couldn't be created. Please try again."
      );
    } finally {
      setCreating(false);
    }
  });

  async function revoke(key: PortalApiKey) {
    await revokePortalApiKey(await token(), teamSlug, portalId, key.id);
    queryClient.setQueryData(queryKey, (prev: PortalApiKey[] | undefined) =>
      (prev ?? []).filter((k) => k.id !== key.id)
    );
    setRevokeTarget(null);
  }

  function closeModal() {
    setModalOpen(false);
    setCreated(null);
    setCreateError(null);
    reset();
  }

  const columns: Column<PortalApiKey>[] = [
    { key: 'name', header: 'Name', render: (k) => k.name },
    {
      key: 'dateCreated',
      header: 'Created',
      render: (k) =>
        `${formatRelativeTime(k.dateCreated)}${k.createdByName ? ` by ${k.createdByName}` : ''}`
    },
    {
      key: 'lastUsed',
      header: 'Last used',
      render: (k) =>
        k.lastUsed ? (
          formatRelativeTime(k.lastUsed)
        ) : (
          <span className="text-text-muted">Never</span>
        )
    },
    {
      key: 'revoke',
      header: '',
      render: (k) => (
        <button
          onClick={() => setRevokeTarget(k)}
          className="text-sm text-danger hover:underline"
        >
          Revoke
        </button>
      )
    }
  ];

  return (
    <PortalDetailSection
      title="API keys"
      subtitle={
        <>
          For a portal you build yourself: a key reads what this portal shows,
          and nothing else, through the{' '}
          <a
            href={`${DOCS_URL}/portal-api`}
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2 hover:text-text-primary"
          >
            Portal API
          </a>
          . Keep keys on your server.
        </>
      }
      action={
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setModalOpen(true)}
        >
          <Plus size={13} /> New key
        </Button>
      }
    >
      {keysQuery.isPending ? (
        <TableSkeleton columns={4} />
      ) : keysQuery.isError ? (
        <ErrorMessage message="This portal's API keys couldn't be loaded." />
      ) : keys.length === 0 ? (
        <SectionEmpty>
          No keys yet. You only need one to build a portal of your own.
        </SectionEmpty>
      ) : (
        <Table columns={columns} rows={keys} rowKey={(k) => k.id} />
      )}

      {created ? (
        <Modal
          open={modalOpen}
          onClose={closeModal}
          title="Key created"
          description="Copy this key now - it won't be shown again."
          footer={
            <Button variant="secondary" onClick={closeModal}>
              Done
            </Button>
          }
        >
          <div className="flex items-center rounded-control border border-border bg-bg-input px-3 py-2">
            <span className="flex-1 break-all font-mono text-xs text-text-secondary">
              {created.raw}
            </span>
            <CopyButton text={created.raw} />
          </div>
        </Modal>
      ) : (
        <Modal
          open={modalOpen}
          onClose={closeModal}
          title="New API key"
          description="Name it for where it's used, so you know which to revoke."
          footer={
            <>
              <Button variant="secondary" onClick={closeModal}>
                Cancel
              </Button>
              <Button loading={creating} disabled={!isValid} onClick={onCreate}>
                Create
              </Button>
            </>
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void onCreate();
            }}
            className="flex flex-col gap-3"
          >
            <FormField
              id="portal-api-key-name"
              label="Name"
              placeholder="e.g. Client site (production)"
              error={errors.name?.message}
              {...register('name', {
                validate: (v) => (v ?? '').trim().length > 0 || 'Name the key',
                maxLength: {
                  value: 100,
                  message: 'At most 100 characters'
                }
              })}
            />
            {createError && <ErrorMessage message={createError} />}
          </form>
        </Modal>
      )}

      {revokeTarget && (
        <DeleteModal
          title="Revoke API key"
          description={
            <>
              Anything using{' '}
              <span className="font-medium text-text-primary">
                {revokeTarget.name}
              </span>{' '}
              will stop working immediately.
            </>
          }
          confirmText={revokeTarget.name}
          actionLabel="Revoke key"
          onConfirm={() => revoke(revokeTarget)}
          onClose={() => setRevokeTarget(null)}
        />
      )}
    </PortalDetailSection>
  );
}
