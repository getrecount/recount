import { ExternalLink, PanelRight } from 'lucide-react';

import type { TraceLookup } from '@/api/lookups';
import { focusRing } from '@/components/focusRing';

const base = `inline-flex h-6 items-center gap-1 rounded-control border px-2 text-[11px] font-medium transition-colors ${focusRing}`;
const idle = `${base} border-border-strong text-text-secondary hover:text-text-primary`;
const active = `${base} border-accent/40 bg-accent-muted text-accent`;

export default function LookupButton({
  lookup,
  open,
  onToggle
}: {
  lookup: TraceLookup;
  open: boolean;
  onToggle: () => void;
}) {
  if (lookup.kind === 'link') {
    return lookup.href ? (
      <a
        href={lookup.href}
        target="_blank"
        rel="noopener noreferrer"
        className={idle}
      >
        {lookup.label}
        <ExternalLink size={11} aria-hidden />
      </a>
    ) : null;
  }
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className={open ? active : idle}
    >
      <PanelRight size={11} aria-hidden />
      {lookup.label}
    </button>
  );
}
