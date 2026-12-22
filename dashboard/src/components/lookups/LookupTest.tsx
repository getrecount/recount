import { useMutation } from '@tanstack/react-query';
import { useAuth } from '@/auth';

import { ApiError } from '@/api/client';
import { testLookup, type LookupTest as Tested } from '@/api/lookups';
import Button from '@/components/Button';
import { formatRelativeTime } from '@/utils/format';
import { joinList } from '@/utils/format';
import { lookupErrorMessage } from './lookupErrorMessage';

function Outcome({
  tested,
  keys,
  tracesFrom
}: {
  tested: Tested;
  keys: string[];
  tracesFrom?: string;
}) {
  const { trace, result } = tested;
  if (!trace || !result) {
    return (
      <p className="text-xs text-text-muted">
        No trace {tracesFrom ? `from ${tracesFrom} ` : ''}in the last 30 days
        has{' '}
        {keys.length === 1 ? `a ${keys[0]}` : `a value for ${joinList(keys)}`}{' '}
        to test with.
      </p>
    );
  }
  const tried = (
    <p className="text-xs text-text-muted">
      Tried with {trace.name}, {formatRelativeTime(trace.dateCreated)}.
    </p>
  );
  if (result.status === 'ok') {
    const fields = result.sections.reduce((n, s) => n + s.fields.length, 0);
    return (
      <div className="flex flex-col gap-0.5">
        <p className="text-xs text-success">
          Worked in {result.durationMs} ms: {fields}{' '}
          {fields === 1 ? 'field' : 'fields'} in {result.sections.length}{' '}
          {result.sections.length === 1 ? 'section' : 'sections'}.
        </p>
        {tried}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-0.5">
      <p
        className={`text-xs ${result.status === 'not_found' ? 'text-warning' : 'text-danger'}`}
      >
        {result.status === 'not_found'
          ? 'Your endpoint answered 404: it found nothing for that value.'
          : lookupErrorMessage(result.error, result.httpStatus, {
              portal: false
            })}
      </p>
      {tried}
    </div>
  );
}

// Tests an endpoint with the project's latest trace. `tracesFrom` names which
// traces the URL is for, such as "staging".
export default function LookupTest({
  teamSlug,
  projectSlug,
  lookupId,
  keys,
  environment,
  tracesFrom
}: {
  teamSlug: string;
  projectSlug: string;
  lookupId: string;
  // The button's key first.
  keys: string[];
  environment?: string;
  tracesFrom?: string;
}) {
  const { getToken } = useAuth();
  const test = useMutation({
    mutationFn: async () => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return testLookup(token, teamSlug, projectSlug, lookupId, environment);
    }
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          loading={test.isPending}
          onClick={() => test.mutate()}
        >
          Send a test
        </Button>
      </div>
      {test.data && (
        <Outcome tested={test.data} keys={keys} tracesFrom={tracesFrom} />
      )}
      {test.isError && (
        <p className="text-xs text-danger">
          {test.error instanceof ApiError && test.error.status < 500
            ? test.error.message
            : "Couldn't send the test. Try again."}
        </p>
      )}
    </div>
  );
}
