import { useCallback, useRef, useState } from 'react';
import { useSignOut, useUser } from '@/auth';
import { LogOut } from 'lucide-react';

import { usePopoverDismiss } from '@/hooks/useDismiss';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters =
    parts.length > 1
      ? parts[0][0] + parts[parts.length - 1][0]
      : name.slice(0, 2);
  return letters.toUpperCase();
}

// Sign-out returns to this portal, never the domain root, which has no
// page of its own.
export default function PortalAccountMenu({ homePath }: { homePath: string }) {
  const { user } = useUser();
  const signOut = useSignOut();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const dismissHandlers = usePopoverDismiss(ref, buttonRef, open, close);

  if (!user) {
    return null;
  }
  const email = user.email ?? '';
  const name = user.fullName || email;

  return (
    <div ref={ref} className="relative" {...dismissHandlers}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${name}`}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full min-w-0 items-center gap-2.5 rounded-control px-2.5 py-2 text-left transition-colors hover:bg-text-primary/[0.04] focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-control bg-accent/20 text-[11px] font-semibold text-text-primary"
        >
          {initials(name)}
        </span>
        <span className="min-w-0 truncate text-sm font-medium text-text-primary">
          {name}
        </span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute bottom-full left-0 z-50 mb-2 w-64 overflow-hidden rounded-surface border border-border bg-bg-surface shadow-[0_12px_32px_-12px_rgb(0_0_0/0.35)]"
        >
          <div className="border-b border-border px-4 py-3">
            {user.fullName && (
              <p className="truncate text-sm font-semibold text-text-primary">
                {user.fullName}
              </p>
            )}
            <p className="truncate text-[13px] text-text-secondary">{email}</p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => void signOut({ redirectUrl: homePath })}
            className="flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm text-text-secondary transition-colors hover:bg-text-primary/[0.04] hover:text-text-primary"
          >
            <LogOut size={14} />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
