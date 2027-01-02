import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { format, parseISO } from 'date-fns';
import { Trash2 } from 'lucide-react';

import { useAuth } from '@/auth';
import { addComment, deleteComment } from '@/api/issues';
import { queryKeys } from '@/api/queryKeys';
import Button from '@/components/Button';
import ErrorMessage from '@/components/ErrorMessage';
import { fieldClassName } from '@/components/fieldStyles';
import type { IssueEvent } from '@/types/issue';
import { formatRelativeTime } from '@/utils/format';
import { personName } from '@/utils/person';

// The API's limit.
const EVENTS_SHOWN = 100;

const DID: Record<Exclude<IssueEvent['type'], 'recurred'>, string> = {
  commented: 'commented',
  resolved: 'resolved this',
  muted: 'muted this',
  unmuted: 'unmuted this',
  reopened: 'reopened this'
};

function Event({
  event,
  onDelete,
  deleting
}: {
  event: IssueEvent;
  onDelete: () => void;
  deleting: boolean;
}) {
  return (
    <li className="flex flex-col gap-1.5 text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 break-words text-text-secondary">
          {event.type === 'recurred' ? (
            'Happened again, so it reopened'
          ) : (
            <>
              <span className="font-medium text-text-primary">
                {event.author ? personName(event.author) : 'Someone'}
              </span>{' '}
              {DID[event.type]}
            </>
          )}
        </p>
        <time
          dateTime={event.dateCreated}
          title={format(parseISO(event.dateCreated), 'd MMM yyyy, h:mm a')}
          className="shrink-0 text-xs text-text-muted"
        >
          {formatRelativeTime(event.dateCreated)}
        </time>
      </div>
      {event.body && (
        <div className="flex items-start justify-between gap-2 rounded-control bg-text-primary/[0.04] px-3 py-2">
          <p className="min-w-0 whitespace-pre-wrap break-words text-text-primary">
            {event.body}
          </p>
          {event.mine && (
            <button
              aria-label="Delete comment"
              title="Delete comment"
              disabled={deleting}
              onClick={onDelete}
              className="mt-0.5 shrink-0 text-text-muted transition-colors hover:text-danger disabled:opacity-50"
            >
              <Trash2 size={13} />
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export default function IssueActivity({
  issueId,
  events,
  teamId,
  projectSlug
}: {
  issueId: string;
  events: IssueEvent[];
  teamId: string;
  projectSlug: string;
}) {
  const { getToken } = useAuth();
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');

  const token = async () => {
    const value = await getToken();
    if (!value) {
      throw new Error('Not authenticated');
    }
    return value;
  };
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.issue(teamId, projectSlug, issueId)
    });
  const add = useMutation({
    mutationFn: async (text: string) =>
      addComment(await token(), teamId, projectSlug, issueId, text),
    // Unless they've carried on typing.
    onSuccess: (_, sent) => setBody((now) => (now.trim() === sent ? '' : now)),
    onSettled: refresh
  });
  const remove = useMutation({
    mutationFn: async (commentId: number) =>
      deleteComment(await token(), teamId, projectSlug, issueId, commentId),
    onSettled: refresh
  });

  return (
    <section className="card divide-y divide-border">
      <form
        className="flex flex-col gap-3 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate(body.trim());
        }}
      >
        <h2 className="label-mono text-text-muted">Activity</h2>
        <textarea
          aria-label="Comment"
          rows={2}
          maxLength={2000}
          placeholder="What was wrong, or what you’re doing about it"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className={fieldClassName('md')}
        />
        {add.isError && (
          <ErrorMessage message="Couldn't add your comment. Try again." />
        )}
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          disabled={!body.trim() || add.isPending}
          className="self-end"
        >
          Comment
        </Button>
      </form>
      {events.length > 0 && (
        <div className="flex flex-col gap-4 p-5">
          {remove.isError && (
            <ErrorMessage message="Couldn't delete your comment. Try again." />
          )}
          <ol className="flex flex-col gap-4">
            {events.map((event) => (
              <Event
                key={event.id}
                event={event}
                deleting={remove.isPending}
                onDelete={() => {
                  if (confirm('Delete this comment? This cannot be undone.')) {
                    remove.mutate(event.id);
                  }
                }}
              />
            ))}
          </ol>
          {events.length >= EVENTS_SHOWN && (
            <p className="text-xs text-text-muted">
              Showing the latest {EVENTS_SHOWN}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
