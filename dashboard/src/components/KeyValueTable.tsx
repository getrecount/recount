import { isRedacted } from '@/utils/format';
import CopyButton from './CopyButton';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default function KeyValueTable({
  data
}: {
  data: Record<string, unknown>;
}) {
  const entries = Object.entries(data);
  if (entries.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {entries.map(([key, value]) => {
        const redacted = isRedacted(value);
        const str = redacted ? '' : String(value ?? '');
        const isUuid = !redacted && UUID_RE.test(str);
        const display = isUuid ? `${str.slice(0, 8)}…` : str;
        return (
          <div
            key={key}
            className="flex items-center gap-2 overflow-hidden rounded border border-border bg-bg-elevated px-3 py-1.5 text-xs"
          >
            <span className="text-text-muted">{key}</span>
            <span className="h-3 w-px bg-border" />
            {redacted ? (
              <span className="font-mono text-text-muted">******</span>
            ) : (
              <span
                className={`font-medium text-text-primary ${isUuid ? 'font-mono' : ''}`}
              >
                {display}
              </span>
            )}
            {isUuid && (
              <CopyButton
                text={str}
                size={11}
                className="ml-0.5 text-text-muted transition-colors hover:text-text-primary"
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
