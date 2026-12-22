import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useAuth } from '@/auth';
import { useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';

import Badge from '@/components/Badge';
import Button from '@/components/Button';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import CopyButton from '@/components/CopyButton';
import DeleteModal from '@/components/DeleteModal';
import Modal from '@/components/Modal';
import SettingsSection from '@/components/SettingsSection';
import Table, { type Column } from '@/components/Table';
import FormField from '@/components/FormField';
import { formatRelativeTime } from '@/utils/format';
import { getApiKeys, createApiKey, revokeApiKey } from '@/api/keys';
import { queryKeys } from '@/api/queryKeys';
import type { ApiKey, CreatedApiKey } from '@/types/apiKey';

type Fields = { name: string; sandbox: boolean };

export default function ApiKeysSection() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const queryClient = useQueryClient();

  const [revokeTarget, setRevokeTarget] = useState<ApiKey | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdKey, setCreatedKey] = useState<CreatedApiKey | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isValid }
  } = useForm<Fields>({ mode: 'onChange', defaultValues: { sandbox: false } });

  const keysQuery = useQuery({
    queryKey: queryKeys.apiKeys(teamId!, projectSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getApiKeys(token, teamId!, projectSlug!, signal);
    },
    enabled: !!teamId && !!projectSlug
  });

  const showSkeleton = useMinLoadingTime(keysQuery.isPending);

  const onSubmit = handleSubmit(async ({ name, sandbox }) => {
    setCreating(true);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const created = await createApiKey(
        token,
        teamId!,
        projectSlug!,
        name.trim(),
        sandbox
      );
      queryClient.setQueryData(
        queryKeys.apiKeys(teamId!, projectSlug!),
        (prev: ApiKey[] | undefined) => [...(prev ?? []), created]
      );
      setCreatedKey(created);
      setModalOpen(true);
      reset();
    } finally {
      setCreating(false);
    }
  });

  const handleRevoke = async (key: ApiKey) => {
    const token = await getToken();
    if (!token) {
      return;
    }
    await revokeApiKey(token, teamId!, projectSlug!, key.id);
    queryClient.setQueryData(
      queryKeys.apiKeys(teamId!, projectSlug!),
      (prev: ApiKey[] | undefined) =>
        (prev ?? []).filter((k) => k.id !== key.id)
    );
    setRevokeTarget(null);
  };

  const nameField = (placeholder: string) => (
    <FormField
      id="key-name"
      label="Name"
      placeholder={placeholder}
      error={errors.name?.message}
      {...register('name', {
        required: 'Key name is required',
        minLength: {
          value: 3,
          message: 'Key name must be at least 3 characters'
        },
        maxLength: {
          value: 100,
          message: 'Key name must be at most 100 characters'
        }
      })}
    />
  );

  const sandboxField = (
    <label className="mt-4 flex items-center gap-2 text-sm text-text-secondary">
      <input type="checkbox" {...register('sandbox')} />
      Sandbox key
    </label>
  );

  const columns: Column<ApiKey>[] = [
    { key: 'name', header: 'Name', render: (k) => k.name },
    {
      key: 'sandbox',
      header: 'Environment',
      render: (k) => (
        <Badge
          label={k.sandbox ? 'Sandbox' : 'Live'}
          variant={k.sandbox ? 'warning' : 'success'}
        />
      )
    },
    {
      key: 'dateCreated',
      header: 'Created',
      render: (k) => formatRelativeTime(k.dateCreated)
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

  const closeModal = () => {
    setModalOpen(false);
    setCreatedKey(null);
  };

  const modal = createdKey ? (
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
          {createdKey.raw}
        </span>
        <CopyButton text={createdKey.raw} />
      </div>
    </Modal>
  ) : (
    <Modal
      open={modalOpen}
      onClose={closeModal}
      title="New API key"
      footer={
        <>
          <Button variant="secondary" onClick={closeModal}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={creating}
            disabled={!isValid}
            onClick={onSubmit}
          >
            Create
          </Button>
        </>
      }
    >
      {nameField('e.g. Production')}
      {sandboxField}
    </Modal>
  );

  const keys = keysQuery.data ?? [];

  return (
    <SettingsSection
      title="API keys"
      subtitle="Keys your services use to send traces to this project."
      actions={
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setModalOpen(true)}
        >
          <Plus size={14} /> New key
        </Button>
      }
    >
      {showSkeleton ? (
        <TableSkeleton columns={5} />
      ) : keys.length === 0 ? (
        <p className="text-sm text-text-muted">
          No API keys yet. Create one to start sending traces to this project.
        </p>
      ) : (
        <Table columns={columns} rows={keys} rowKey={(k) => k.id} />
      )}
      {modal}
      {revokeTarget && (
        <DeleteModal
          title="Revoke API key"
          description={
            <>
              This will permanently revoke{' '}
              <span className="font-medium text-text-primary">
                {revokeTarget.name}
              </span>
              . Any integrations using this key will stop working immediately.
            </>
          }
          confirmText={revokeTarget.name}
          actionLabel="Revoke key"
          onConfirm={() => handleRevoke(revokeTarget)}
          onClose={() => setRevokeTarget(null)}
        />
      )}
    </SettingsSection>
  );
}
