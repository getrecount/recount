import { RefreshCw } from 'lucide-react';

import { iconButtonClassName } from '@/components/Button';
import { Tooltip } from '@/components/Tooltip';

type Refetchable = {
  refetch: () => unknown;
  isFetching: boolean;
  isEnabled: boolean;
};

// Skips disabled queries: refetch() would run them without their inputs.
export default function RefreshButton({ queries }: { queries: Refetchable[] }) {
  const enabled = queries.filter((q) => q.isEnabled);
  const fetching = queries.some((q) => q.isFetching);
  return (
    <Tooltip label="Refresh" side="bottom">
      <button
        type="button"
        onClick={() => enabled.forEach((q) => q.refetch())}
        disabled={fetching || enabled.length === 0}
        aria-label="Refresh"
        className={iconButtonClassName('secondary', '', 'md')}
      >
        <RefreshCw size={14} className={fetching ? 'animate-spin' : ''} />
      </button>
    </Tooltip>
  );
}
