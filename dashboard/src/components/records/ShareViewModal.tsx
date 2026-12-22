import { useState } from 'react';
import { useAuth } from '@/auth';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import FormField from '@/components/FormField';
import Modal from '@/components/Modal';
import SelectField from '@/components/SelectField';
import { ApiError } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { createSharedView } from '@/api/records';
import { getReportPortals } from '@/api/reports';
import type { View } from '@/types/record';

// Every portal member sees it among their saved views.
export default function ShareViewModal({
  teamSlug,
  projectSlug,
  view,
  onClose,
  onShared
}: {
  teamSlug: string;
  projectSlug: string;
  view: View;
  onClose: () => void;
  onShared: (portalName: string, viewName: string) => void;
}) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const portalsQuery = useQuery({
    queryKey: queryKeys.reportPortals(teamSlug, projectSlug),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getReportPortals(token, teamSlug, projectSlug, signal);
    }
  });
  const portals = portalsQuery.data ?? [];
  const [portalId, setPortalId] = useState('');
  const chosen = portalId || portals[0]?.id || '';
  const [name, setName] = useState('');
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleShare(e?: React.FormEvent) {
    e?.preventDefault();
    if (!chosen || !name.trim()) {
      return;
    }
    setSharing(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) {
        return;
      }
      await createSharedView(token, teamSlug, projectSlug, chosen, {
        name: name.trim(),
        view
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.sharedViews(teamSlug, projectSlug, chosen)
      });
      onShared(
        portals.find((p) => p.id === chosen)?.name ?? 'the portal',
        name.trim()
      );
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't share the view. Please try again."
      );
      setSharing(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Share view with a portal"
      description="Everyone in the portal can open it from their saved views. Fields the portal can't see are refused."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={sharing}
            disabled={!chosen || !name.trim()}
            onClick={() => handleShare()}
          >
            Share view
          </Button>
        </>
      }
    >
      {portalsQuery.isPending ? (
        <p className="text-sm text-text-muted">Loading portals…</p>
      ) : portals.length === 0 ? (
        <p className="text-sm text-text-muted">
          This project has no portals to share with yet.
        </p>
      ) : (
        <form onSubmit={handleShare} className="space-y-4">
          <SelectField
            id="share-view-portal"
            label="Portal"
            value={chosen}
            onChange={(e) => setPortalId(e.target.value)}
          >
            {portals.map((portal) => (
              <option key={portal.id} value={portal.id}>
                {portal.name}
              </option>
            ))}
          </SelectField>
          <FormField
            id="share-view-name"
            label="Name"
            placeholder="Weekly summary"
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {error && <ErrorMessage message={error} />}
        </form>
      )}
    </Modal>
  );
}
