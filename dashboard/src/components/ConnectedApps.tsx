import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plug } from 'lucide-react';

import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import { SectionHeader } from '@/components/PageHeader';
import Skeleton from '@/components/Skeleton';
import { ApiError } from '@/api/client';
import { getConnections, removeConnection } from '@/api/oauth';
import { queryKeys } from '@/api/queryKeys';
import { formatRelativeTime } from '@/utils/format';

// Apps authorized over MCP. Disconnecting takes effect immediately.
export default function ConnectedApps() {
  const queryClient = useQueryClient();
  const connectionsQuery = useQuery({
    queryKey: queryKeys.oauthConnections(),
    queryFn: ({ signal }) => getConnections(signal)
  });
  const [error, setError] = useState<string | null>(null);

  const disconnect = useMutation({
    mutationFn: (connectionId: string) => removeConnection(connectionId),
    onMutate: () => setError(null),
    onError: (err) =>
      setError(
        err instanceof ApiError
          ? err.message
          : "Couldn't disconnect it. Please try again."
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.oauthConnections()
      })
  });

  const connections = connectionsQuery.data;

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Connected apps"
        subtitle="AI assistants you've let read your Recount data over MCP."
      />

      {connectionsQuery.isPending ? (
        <div className="rounded-surface border border-border p-4">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="mt-2 h-4 w-56" />
        </div>
      ) : connectionsQuery.isError ? (
        <ErrorMessage message="Couldn't load your connected apps." />
      ) : connections!.length === 0 ? (
        <p className="rounded-surface border border-dashed border-border p-4 text-sm text-text-muted">
          No apps connected. Add Recount to an AI assistant that supports MCP
          and it'll ask you here first.
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-control border border-border">
          {connections!.map((connection) => (
            <li key={connection.id} className="flex items-center gap-3 p-4">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-control bg-bg-elevated text-text-secondary">
                <Plug size={16} aria-hidden />
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-text-primary">
                  {connection.clientName ?? 'Unnamed app'}
                </p>
                <p className="text-xs text-text-muted">
                  Connected {formatRelativeTime(connection.dateCreated)}
                  {connection.dateLastUsed &&
                    ` · last used ${formatRelativeTime(connection.dateLastUsed)}`}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={
                  disconnect.isPending && disconnect.variables === connection.id
                }
                disabled={disconnect.isPending}
                onClick={() => disconnect.mutate(connection.id)}
              >
                Disconnect
              </Button>
            </li>
          ))}
        </ul>
      )}
      {error && <ErrorMessage message={error} />}
    </div>
  );
}
