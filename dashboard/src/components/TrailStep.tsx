import { useCallback, useRef, useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';

import { focusRing } from './focusRing';
import { useDismiss } from '@/hooks/useDismiss';

// A step of the top bar's trail (recount / team / project), with a switcher menu.
const trailStep = `min-w-0 truncate rounded-control px-2 py-1 text-sm transition-colors hover:bg-text-primary/[0.06] ${focusRing}`;
export const trailLink = `${trailStep} max-w-36 font-medium text-text-primary lg:max-w-56`;
export const trailCrumb = `${trailStep} text-text-secondary hover:text-text-primary`;

export function TrailSlash() {
  return (
    <span
      aria-hidden
      className="shrink-0 select-none text-lg text-text-muted/40"
    >
      /
    </span>
  );
}

const trailMenuItem =
  'flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-text-primary/[0.06]';
export const trailMenuChoice = `${trailMenuItem} text-text-primary aria-[current]:font-medium`;
export const trailMenuAction = `${trailMenuItem} text-text-secondary hover:text-text-primary`;

export function TrailMenuMark({
  current = false,
  icon
}: {
  current?: boolean;
  icon?: React.ReactNode;
}) {
  if (current) {
    return <Check size={14} className="shrink-0" />;
  }
  return icon ?? <span className="w-3.5 shrink-0" />;
}

export default function TrailStep({
  link,
  switchLabel,
  menuTitle,
  menu
}: {
  link: React.ReactNode;
  // "Switch team"
  switchLabel: string;
  menuTitle: string;
  menu: (close: () => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  return (
    <div ref={ref} className="relative flex min-w-0 items-center">
      {link}
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={switchLabel}
        className={`flex size-7 shrink-0 items-center justify-center rounded-control text-text-muted transition-colors hover:bg-text-primary/[0.06] hover:text-text-primary aria-expanded:bg-text-primary/[0.06] aria-expanded:text-text-primary ${focusRing}`}
      >
        <ChevronsUpDown size={14} />
      </button>
      {open && (
        <div className="popover-panel absolute left-0 top-full z-50 mt-1.5 flex max-h-96 w-64 flex-col overflow-y-auto rounded-surface border border-border bg-bg-elevated p-1 shadow-xl shadow-black/30 light:bg-bg-surface light:shadow-black/10">
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-text-muted">
            {menuTitle}
          </p>
          {menu(close)}
        </div>
      )}
    </div>
  );
}
