import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

import CopyButton from '@/components/CopyButton';

// A note goes on its own line, so it never wraps mid-value.
export function Detail({
  label,
  note,
  className,
  children
}: {
  label: string;
  note?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`min-w-0 ${className ?? ''}`}>
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-text-primary">
        {children}
        {note && <span className="block text-xs text-text-muted">{note}</span>}
      </dd>
    </div>
  );
}

export function Hash({ value }: { value: string | null }) {
  if (!value) {
    return <span className="text-text-muted">–</span>;
  }
  return (
    <span className="flex items-center gap-1.5">
      <span className="truncate font-mono text-xs">{value}</span>
      <CopyButton
        text={value}
        size={13}
        aria-label="Copy"
        className="flex shrink-0 text-text-muted transition-colors hover:text-text-primary"
      />
    </span>
  );
}

// Folded away: they're for the verify page, not for reading.
export function Fingerprints({
  entries
}: {
  entries: { label: string; value: string | null }[];
}) {
  const [open, setOpen] = useState(false);
  if (entries.length === 0) {
    return null;
  }
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-xs text-text-muted transition-colors hover:text-text-primary"
      >
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        Fingerprints, for checking a copy on the verify page
      </button>
      <dl hidden={!open} className="mt-3 space-y-3">
        {/* Labels can repeat: CSVs are named by their records, which an
            expired report no longer has. */}
        {entries.map((entry, i) => (
          <Detail key={i} label={entry.label}>
            <Hash value={entry.value} />
          </Detail>
        ))}
      </dl>
    </div>
  );
}
