import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { setUnauthorizedHandler } from '@/api/client';
import { queryKeys } from '@/api/queryKeys';
import { useSessionUnreachable } from './session';

// Marks us signed out on any 401; the route guard does the rest. Also shows a
// notice when the API is unreachable, instead of a blank page.
export default function SessionWatcher() {
  const queryClient = useQueryClient();
  useEffect(() => {
    setUnauthorizedHandler(() => {
      queryClient.setQueryData(queryKeys.session(), null);
    });
    return () => setUnauthorizedHandler(null);
  }, [queryClient]);

  if (!useSessionUnreachable()) {
    return null;
  }
  return (
    <p
      role="status"
      className="fixed inset-x-0 top-1/3 px-4 text-center text-sm text-text-muted"
    >
      We're having trouble reaching Recount. Still trying…
    </p>
  );
}
