import { useRef, useState } from 'react';
import { useAuth } from '@/auth';
import { useParams } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Eraser } from 'lucide-react';

import Badge from '@/components/Badge';
import Button from '@/components/Button';
import CodeInput, { CODE_LENGTH } from '@/components/CodeInput';
import ErrorMessage from '@/components/ErrorMessage';
import FormField from '@/components/FormField';
import Modal from '@/components/Modal';
import SelectField from '@/components/SelectField';
import SettingsSection from '@/components/SettingsSection';
import { TableSkeleton, useMinLoadingTime } from '@/components/Skeleton';
import Table, { type Column } from '@/components/Table';
import { ApiError } from '@/api/client';
import {
  confirmEnvironmentPurge,
  getEnvironmentPurges,
  previewEnvironmentPurge,
  requestEnvironmentPurge,
  type EnvironmentPurge
} from '@/api/environmentPurges';
import { queryKeys } from '@/api/queryKeys';
import { formatRelativeTime } from '@/utils/format';

const RUNNING_POLL_MS = 5000;

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

// Purging needs the environment's name typed, then an emailed code.
export default function EnvironmentPurgeSection() {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const [modalOpen, setModalOpen] = useState(false);

  const purgesQuery = useQuery({
    queryKey: queryKeys.environmentPurges(teamId!, projectSlug!),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getEnvironmentPurges(token, teamId!, projectSlug!, signal);
    },
    enabled: !!teamId && !!projectSlug,
    refetchInterval: (query) =>
      query.state.data?.purges.some((p) => !p.dateCompleted)
        ? RUNNING_POLL_MS
        : false
  });
  const showSkeleton = useMinLoadingTime(purgesQuery.isPending);

  const environments = purgesQuery.data?.environments ?? [];
  const purges = purgesQuery.data?.purges ?? [];

  const columns: Column<EnvironmentPurge>[] = [
    {
      key: 'environment',
      header: 'Environment',
      render: (p) => <span className="font-mono text-xs">{p.environment}</span>
    },
    { key: 'by', header: 'Purged by', render: (p) => p.requestedByEmail },
    {
      key: 'when',
      header: 'Started',
      render: (p) => formatRelativeTime(p.dateConfirmed)
    },
    {
      key: 'deleted',
      header: 'Deleted',
      render: (p) =>
        `${count(p.tracesDeleted, 'trace', 'traces')}, ${count(p.recordsDeleted, 'record', 'records')}`
    },
    {
      key: 'status',
      header: 'Status',
      render: (p) =>
        p.dateCompleted ? (
          <Badge label="Done" variant="success" />
        ) : (
          <Badge label="Purging" variant="warning" />
        )
    }
  ];

  return (
    <SettingsSection
      variant="danger"
      title="Purge an environment"
      subtitle="Clear out an environment's data, such as test runs."
      actions={
        <Button
          variant="danger"
          size="sm"
          onClick={() => setModalOpen(true)}
          disabled={environments.length === 0}
        >
          <Eraser size={14} /> Purge an environment
        </Button>
      }
    >
      <p className="text-sm text-text-muted">
        Permanently deletes every trace an environment has received so far, with
        the records and summaries made from them. Traces it receives afterwards
        are kept.
      </p>
      {purgesQuery.isError ? (
        <div className="mt-4">
          <ErrorMessage message="Couldn't load this project's purges." />
        </div>
      ) : showSkeleton ? (
        <div className="mt-4">
          <TableSkeleton columns={5} />
        </div>
      ) : (
        <>
          {environments.length === 0 && (
            <p className="mt-2 text-sm text-text-muted">
              No environments have sent this project traces yet.
            </p>
          )}
          {purges.length > 0 && (
            <div className="mt-4">
              <Table columns={columns} rows={purges} rowKey={(p) => p.id} />
            </div>
          )}
        </>
      )}
      {modalOpen && (
        <PurgeEnvironmentModal
          environments={environments}
          onClose={() => setModalOpen(false)}
        />
      )}
    </SettingsSection>
  );
}

type Step =
  | { name: 'choose' }
  | { name: 'code'; environment: string; purgeId: string; email: string };

function PurgeEnvironmentModal({
  environments,
  onClose
}: {
  environments: string[];
  onClose: () => void;
}) {
  const { teamId, projectSlug } = useParams({ strict: false });
  const { getToken } = useAuth();
  const queryClient = useQueryClient();

  const [step, setStep] = useState<Step>({ name: 'choose' });
  const [environment, setEnvironment] = useState(
    environments.length === 1 ? environments[0] : ''
  );
  const [typed, setTyped] = useState('');
  const [code, setCode] = useState('');
  // Bumped per failed code, to shake the boxes.
  const [misses, setMisses] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  const previewQuery = useQuery({
    queryKey: queryKeys.environmentPurgePreview(
      teamId!,
      projectSlug!,
      environment
    ),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return previewEnvironmentPurge(
        token,
        teamId!,
        projectSlug!,
        environment,
        signal
      );
    },
    enabled: !!teamId && !!projectSlug && !!environment
  });

  const message = (err: unknown) =>
    err instanceof ApiError
      ? err.message
      : 'Something went wrong. Please try again.';

  async function sendCode(again = false) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      const { id, email } = await requestEnvironmentPurge(
        token,
        teamId!,
        projectSlug!,
        environment
      );
      setCode('');
      setStep({ name: 'code', environment, purgeId: id, email });
      if (again) {
        setNotice('We sent a new code.');
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(
    current: Extract<Step, { name: 'code' }>,
    entered: string
  ) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) {
        setBusy(false);
        return;
      }
      await confirmEnvironmentPurge(
        token,
        teamId!,
        projectSlug!,
        current.purgeId,
        entered
      );
      await queryClient.invalidateQueries({
        queryKey: queryKeys.environmentPurges(teamId!, projectSlug!)
      });
      onClose();
    } catch (err) {
      setError(message(err));
      setCode('');
      setMisses((n) => n + 1);
      setBusy(false);
      // Deferred until re-enabled: a disabled field can't take focus.
      setTimeout(() => codeInput.current?.focus());
    }
  }

  if (step.name === 'code') {
    return (
      <Modal
        open
        onClose={onClose}
        title={`Purge ${step.environment}`}
        description={
          <>
            Enter the code we sent to{' '}
            <span className="font-medium text-text-primary">{step.email}</span>.
            The purge starts as soon as you confirm.
          </>
        }
        footer={
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => void confirm(step, code)}
              disabled={code.length !== CODE_LENGTH || busy}
              loading={busy}
            >
              Purge {step.environment}
            </Button>
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.length === CODE_LENGTH && !busy) {
              void confirm(step, code);
            }
          }}
        >
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="purge-code"
              className="text-sm font-medium text-text-secondary"
            >
              Confirmation code
            </label>
            <CodeInput
              id="purge-code"
              inputRef={codeInput}
              value={code}
              disabled={busy}
              misses={misses}
              onChange={setCode}
            />
          </div>
          {error && <ErrorMessage message={error} />}
          {notice && <p className="text-xs text-text-muted">{notice}</p>}
          <button
            type="button"
            className="self-start text-sm text-text-secondary hover:text-text-primary hover:underline disabled:opacity-50"
            disabled={busy}
            onClick={() => void sendCode(true)}
          >
            Send a new code
          </button>
        </form>
      </Modal>
    );
  }

  const preview = previewQuery.data;
  return (
    <Modal
      open
      onClose={onClose}
      title="Purge an environment"
      description="This can't be undone. We'll email you a code to confirm it."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="danger"
            onClick={() => void sendCode()}
            disabled={!environment || typed !== environment || busy}
            loading={busy}
          >
            Email me a code
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <SelectField
          id="purge-environment"
          label="Environment"
          value={environment}
          onChange={(e) => {
            setEnvironment(e.target.value);
            setTyped('');
            setError(null);
          }}
        >
          {environments.length !== 1 && (
            <option value="" disabled>
              Choose an environment
            </option>
          )}
          {environments.map((env) => (
            <option key={env} value={env}>
              {env}
            </option>
          ))}
        </SelectField>
        {environment && (
          <>
            <div className="rounded-control border border-danger/30 bg-danger-muted px-3 py-2.5 text-sm text-text-primary">
              {preview ? (
                <PreviewText environment={environment} preview={preview} />
              ) : previewQuery.isError ? (
                <p>
                  All traces in <span className="font-mono">{environment}</span>{' '}
                  will be deleted, along with all of its records and summaries.
                </p>
              ) : (
                <p className="text-text-muted">Counting traces…</p>
              )}
              <p className="mt-1.5 text-text-muted">
                Reports already generated keep their files until they expire.
              </p>
            </div>
            <FormField
              id="purge-confirm"
              label={`Type "${environment}" to confirm`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={environment}
            />
          </>
        )}
        {error && <ErrorMessage message={error} />}
      </div>
    </Modal>
  );
}

function PreviewText({
  environment,
  preview
}: {
  environment: string;
  preview: { traces: number; capped: boolean };
}) {
  const env = <span className="font-mono">{environment}</span>;
  if (preview.traces === 0) {
    return (
      <p>
        {env} has no traces left. All of its records and summaries will be
        deleted.
      </p>
    );
  }
  return (
    <p>
      <span className="font-medium">
        {preview.capped ? 'More than ' : ''}
        {count(preview.traces, 'trace', 'traces')}
      </span>{' '}
      in {env} will be deleted, along with all of its records and summaries.
    </p>
  );
}
