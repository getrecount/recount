import { useState } from 'react';
import { useUser, useSignOut, useAuth } from '@/auth';
import { useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Pencil, Trash2, X, Check } from 'lucide-react';

import Button from '@/components/Button';
import ConnectedApps from '@/components/ConnectedApps';
import DeleteModal from '@/components/DeleteModal';
import PageHeader, { PageBody, SectionHeader } from '@/components/PageHeader';
import Skeleton from '@/components/Skeleton';
import { getSelf, updateSelf, deleteAccount } from '@/api/users';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { fieldClassName } from '@/components/fieldStyles';

export default function AccountPage() {
  const { user } = useUser();
  const { getToken } = useAuth();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [editing, setEditing] = useState(false);
  const [firstNameInput, setFirstNameInput] = useState('');
  const [lastNameInput, setLastNameInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const selfQuery = useQuery({
    queryKey: queryKeys.self(),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getSelf(token, signal);
    }
  });

  const self = selfQuery.data;
  const ownedTeams = self?.ownedTeams ?? [];

  const blockers = ownedTeams.flatMap((t) => [
    ...t.blockers
      .filter((b) => b.resolution === null)
      .map((b) => ({ key: `${t.teamId}:${b.message}`, message: b.message })),
    ...(t.projectCount > 0
      ? [
          {
            key: `${t.teamId}:projects`,
            message: `"${t.teamName}" has ${t.projectCount} project(s) - delete them first.`
          }
        ]
      : [])
  ]);
  const resolutions = ownedTeams.flatMap((t) =>
    t.blockers.flatMap((b) =>
      b.resolution === null
        ? []
        : [{ key: `${t.teamId}:${b.message}`, message: b.resolution }]
    )
  );
  const memberWarnTeams = ownedTeams.filter((t) => t.memberCount > 0);

  const canDelete = blockers.length === 0;

  function startEditing() {
    setFirstNameInput(self?.firstName ?? '');
    setLastNameInput(self?.lastName ?? '');
    setSaveError(null);
    setEditing(true);
  }

  function cancelEditing() {
    setEditing(false);
    setSaveError(null);
  }

  async function handleSave() {
    const token = await getToken();
    if (!token || !self) {
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const updated = await updateSelf(token, firstNameInput, lastNameInput);
      queryClient.setQueryData(queryKeys.self(), { ...updated, ownedTeams });
      // The name shown around the app comes from the session.
      void queryClient.invalidateQueries({ queryKey: queryKeys.session() });
      setEditing(false);
    } catch (err) {
      setSaveError(
        err instanceof ApiError
          ? err.message
          : 'Failed to save. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    const token = await getToken();
    if (!token) {
      return;
    }
    await deleteAccount(token, resolutions.length > 0);
    await signOut().catch(() => {});
    navigate({ to: '/-/sign-in' });
  }

  const deleteModalDescription = (
    <span className="space-y-3">
      <span className="block text-sm text-text-muted">
        This will permanently delete your account and all owned teams. This
        action cannot be undone.
      </span>
      {resolutions.length > 0 && (
        <span className="block space-y-1.5 rounded border border-warning/30 bg-warning-muted p-3">
          {resolutions.map((r) => (
            <span key={r.key} className="block text-xs text-warning">
              {r.message}
            </span>
          ))}
        </span>
      )}
      {memberWarnTeams.length > 0 && (
        <span className="block space-y-1.5 rounded border border-border p-3">
          {memberWarnTeams.map((t) => (
            <span key={t.teamId} className="block text-xs text-text-muted">
              {t.memberCount === 1 ? '1 member' : `${t.memberCount} members`}{' '}
              will lose access to &quot;{t.teamName}&quot;.
            </span>
          ))}
        </span>
      )}
    </span>
  );

  return (
    <>
      <PageHeader title="Account" subtitle="Your profile and sign-in." />
      <PageBody>
        <div className="max-w-lg space-y-10">
          <div className="space-y-4">
            <div>
              <SectionHeader
                title="Profile"
                subtitle="Your personal account details."
              />
            </div>

            {selfQuery.isPending ? (
              <div className="flex items-center gap-4 rounded-surface border border-border p-4">
                <Skeleton className="h-12 w-12 shrink-0 rounded-control" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-4 w-36" />
                  <Skeleton className="h-4 w-48" />
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-4 rounded-surface border border-border p-4">
                {user?.imageUrl && (
                  <img
                    src={user.imageUrl}
                    alt="Avatar"
                    className="h-12 w-12 shrink-0 rounded-control object-cover"
                  />
                )}
                <div className="min-w-0 flex-1">
                  {editing ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <input
                          autoFocus
                          placeholder="First name"
                          value={firstNameInput}
                          onChange={(e) => setFirstNameInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleSave();
                            }
                            if (e.key === 'Escape') {
                              cancelEditing();
                            }
                          }}
                          className={fieldClassName('sm', 'w-full')}
                        />
                        <input
                          placeholder="Last name"
                          value={lastNameInput}
                          onChange={(e) => setLastNameInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              handleSave();
                            }
                            if (e.key === 'Escape') {
                              cancelEditing();
                            }
                          }}
                          className={fieldClassName('sm', 'w-full')}
                        />
                        <button
                          onClick={handleSave}
                          disabled={
                            saving ||
                            !firstNameInput.trim() ||
                            !lastNameInput.trim()
                          }
                          className="shrink-0 rounded-control p-1.5 text-text-muted enabled:hover:text-text-primary disabled:opacity-40"
                        >
                          <Check size={15} />
                        </button>
                        <button
                          onClick={cancelEditing}
                          disabled={saving}
                          className="shrink-0 rounded-control p-1.5 text-text-muted hover:text-text-primary"
                        >
                          <X size={15} />
                        </button>
                      </div>
                      {saveError && (
                        <p className="text-xs text-danger">{saveError}</p>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-text-primary">
                        {self?.firstName} {self?.lastName}
                      </p>
                      <button
                        onClick={startEditing}
                        className="shrink-0 rounded-control p-1 text-text-muted hover:text-text-primary"
                      >
                        <Pencil size={13} />
                      </button>
                    </div>
                  )}
                  <p className="mt-0.5 text-sm text-text-muted">
                    {self?.email}
                  </p>
                </div>
              </div>
            )}
          </div>

          <ConnectedApps />

          <div className="space-y-4">
            <div>
              <SectionHeader
                variant="danger"
                title="Danger zone"
                subtitle="Irreversible actions that affect your account."
              />
            </div>

            {selfQuery.isPending ? (
              <div className="rounded-surface border border-border p-4">
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-4 w-64" />
                  <Skeleton className="mt-3 h-8 w-32" />
                </div>
              </div>
            ) : (
              <div className="rounded-surface border border-danger/40 p-4">
                <p className="text-sm font-medium text-text-primary">
                  Delete account
                </p>
                <p className="mt-1 text-sm text-text-muted">
                  Permanently deletes your account and all owned teams.
                </p>
                {blockers.length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    {blockers.map((b) => (
                      <div key={b.key} className="flex items-start gap-1.5">
                        <AlertCircle
                          size={14}
                          className="mt-0.5 shrink-0 text-danger"
                        />
                        <p className="text-xs text-danger">{b.message}</p>
                      </div>
                    ))}
                  </div>
                )}
                <Button
                  variant="danger"
                  disabled={!canDelete}
                  onClick={() => setDeleteOpen(true)}
                  className="mt-4"
                >
                  <Trash2 size={14} />
                  Delete account
                </Button>
              </div>
            )}
          </div>
        </div>

        {deleteOpen && (
          <DeleteModal
            title="Delete account"
            description={deleteModalDescription}
            confirmText="DELETE"
            actionLabel="Delete account"
            onConfirm={handleDelete}
            onClose={() => setDeleteOpen(false)}
          />
        )}
      </PageBody>
    </>
  );
}
