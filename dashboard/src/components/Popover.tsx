import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { useDismiss } from '@/hooks/useDismiss';

// Closes on outside click or Escape. The caller renders the trigger.
export default function Popover({
  trigger,
  children,
  align = 'left',
  width = 'w-72',
  className
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  align?: 'left' | 'right';
  width?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((o) => !o), []);

  useDismiss(ref, open, close);

  // Nudge back on screen before paint if it overflows a narrow window.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) {
      return;
    }
    const gutter = 16;
    const { left, right } = panel.getBoundingClientRect();
    const over = right - (document.documentElement.clientWidth - gutter);
    const shift = left < gutter ? gutter - left : over > 0 ? -over : 0;
    panel.style.translate = shift ? `${shift}px 0` : '';
  }, [open]);

  return (
    <div ref={ref} className={`relative ${className ?? ''}`}>
      {trigger({ open, toggle })}
      {open && (
        <div
          ref={panelRef}
          className={`popover-panel absolute top-full z-40 mt-2 ${width} max-w-[calc(100vw-2rem)] border border-border bg-bg-surface shadow-xl shadow-black/20 rounded-surface ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}

export function MenuItem({
  icon,
  children,
  hint,
  danger,
  onClick,
  disabled
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  hint?: React.ReactNode;
  danger?: boolean;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex w-full items-start gap-2.5 rounded-control px-2.5 py-2 text-left text-sm transition-colors disabled:opacity-50 ${danger ? 'text-danger hover:bg-danger/10' : 'text-text-primary hover:bg-bg-elevated'}`}
    >
      {icon && (
        <span className={`mt-0.5 shrink-0 ${danger ? '' : 'text-text-muted'}`}>
          {icon}
        </span>
      )}
      <span className="min-w-0">
        <span className="block">{children}</span>
        {hint && (
          <span className="mt-0.5 block text-xs text-text-muted">{hint}</span>
        )}
      </span>
    </button>
  );
}
