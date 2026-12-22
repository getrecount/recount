import { useEffect, useRef, useState } from 'react';

const MIN_LOADING_MS = 200;

// eslint-disable-next-line react-refresh/only-export-components
export function useMinLoadingTime(isLoading: boolean) {
  // `extending` stays true during the min-time window after isLoading goes false.
  const [extending, setExtending] = useState(isLoading);
  // Track previous prop value so we can respond to transitions during render.
  // https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes
  const [prevIsLoading, setPrevIsLoading] = useState(isLoading);
  const startRef = useRef<number | null>(null);

  if (prevIsLoading !== isLoading) {
    setPrevIsLoading(isLoading);
    if (!isLoading) {
      setExtending(true);
    }
  }

  useEffect(() => {
    if (isLoading) {
      startRef.current = Date.now();
      return;
    }
    const elapsed =
      startRef.current != null ? Date.now() - startRef.current : MIN_LOADING_MS;
    startRef.current = null;
    const remaining = Math.max(0, MIN_LOADING_MS - elapsed);
    const timer = setTimeout(() => setExtending(false), remaining);
    return () => clearTimeout(timer);
  }, [isLoading]);

  return isLoading || extending;
}

export default function Skeleton({ className }: { className?: string }) {
  return (
    <div
      className={`animate-pulse rounded bg-bg-elevated ${className ?? ''}`}
    />
  );
}

export function TableSkeleton({
  columns,
  rows = 8
}: {
  columns: number;
  rows?: number;
}) {
  return (
    <div className="card overflow-hidden">
      <table className="w-full">
        <thead>
          <tr className="border-b border-border">
            {Array.from({ length: columns }).map((_, i) => (
              <th key={i} className="px-4 py-3">
                <Skeleton className="h-3 w-16" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }).map((_, i) => (
            <tr key={i} className="border-b border-border last:border-0">
              {Array.from({ length: columns }).map((_, j) => (
                <td key={j} className="px-4 py-3">
                  <Skeleton className={`h-4 ${j === 0 ? 'w-36' : 'w-24'}`} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
