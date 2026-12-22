import { useCallback, useState, useRef } from 'react';
import { ChevronDown } from 'lucide-react';

import { usePageChrome } from './PageHeader';
import { fieldClassName } from './fieldStyles';
import { useDismiss } from '@/hooks/useDismiss';

export default function Dropdown({
  label,
  children,
  align = 'right'
}: {
  label: React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  align?: 'left' | 'right';
}) {
  const portal = usePageChrome() === 'portal';
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useDismiss(ref, open, close);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={
          portal
            ? 'flex items-center gap-2 rounded-control border border-border-strong px-3 py-2 text-sm text-text-primary transition-colors hover:bg-text-primary/[0.04]'
            : fieldClassName(
                'md',
                'flex items-center gap-2 whitespace-nowrap aria-expanded:border-text-muted/60'
              )
        }
      >
        {label}
        <ChevronDown
          size={14}
          className={`text-text-muted transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          className={`absolute top-full z-50 mt-1.5 flex max-h-80 min-w-44 flex-col overflow-y-auto rounded-surface border border-border p-1 shadow-lg ${portal ? 'bg-bg-surface' : 'bg-bg-elevated'} ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}
