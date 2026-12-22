import { useState, type ReactNode } from 'react';

// Values longer than this take the full row rather than half of it.
const WIDE_VALUE = 18;

// An `action` (a lookup's button) makes the tile take the full row.
export function MetadataEntry({
  metaKey,
  value,
  action
}: {
  metaKey: string;
  value: string;
  action?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  const copy = () => {
    navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div
      className={`min-w-0 ${action || value.length > WIDE_VALUE ? 'col-span-2' : ''}`}
    >
      <div className="truncate text-[11px] text-text-muted">{metaKey}</div>
      <div className="flex items-center gap-2">
        <button
          onClick={copy}
          title={`${value}\n\nClick to copy`}
          className={`block min-w-0 max-w-full truncate text-left font-mono text-xs transition-colors ${copied ? 'text-success' : 'text-text-primary hover:text-accent'}`}
        >
          {copied ? 'Copied!' : value}
        </button>
        {action && <div className="ml-auto shrink-0">{action}</div>}
      </div>
    </div>
  );
}
