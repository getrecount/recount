import { useCallback, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { LogOut, Settings } from 'lucide-react';

import { focusRing } from './focusRing';
import { useSignOut, useUser } from '@/auth';
import { useDismiss } from '@/hooks/useDismiss';
import { getOperator, getPlugins } from '@/plugins';

const item =
  'flex w-full items-center gap-2 px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-text-primary/[0.04] hover:text-text-primary';
const legal =
  'text-xs text-text-muted transition-colors hover:text-text-secondary';

// Operator details and terms show only if a plugin provides them (getOperator).
export default function AccountMenu() {
  const { user } = useUser();
  const operator = getOperator();
  const signOut = useSignOut();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(ref, open, close);

  if (!user) {
    return (
      <div className="size-8 animate-pulse rounded-control bg-text-muted/20" />
    );
  }

  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  const initials =
    [user.firstName?.[0], user.lastName?.[0]].filter(Boolean).join('') || '?';

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Account - ${name || user.email}`}
        className={`flex size-8 items-center justify-center rounded-control bg-text-primary/[0.08] text-xs font-medium text-text-secondary ring-1 ring-inset ring-border transition-colors hover:bg-text-primary/[0.12] hover:text-text-primary ${focusRing}`}
      >
        {initials}
      </button>
      {open && (
        <div className="popover-panel absolute right-0 top-full z-50 mt-2 w-60 overflow-hidden rounded-surface border border-border bg-bg-elevated shadow-xl shadow-black/30 light:bg-bg-surface light:shadow-black/10">
          <div className="border-b border-border px-3 py-2.5">
            <p className="truncate text-sm font-medium text-text-primary">
              {name}
            </p>
            <p className="truncate text-xs text-text-muted">{user.email}</p>
          </div>
          <Link to="/-/account" className={item} onClick={close}>
            <Settings size={14} />
            Account settings
          </Link>
          {getPlugins().flatMap((plugin) =>
            (plugin.accountMenuItems ?? []).map((Item, i) => (
              <Item
                key={`${plugin.name}:${i}`}
                className={item}
                onClose={close}
              />
            ))
          )}
          <button onClick={() => signOut()} className={item}>
            <LogOut size={14} />
            Sign out
          </button>
          {operator && (
            <div className="border-t border-border px-3 py-2">
              <p className="text-xs text-text-muted">
                &copy; {new Date().getFullYear()} {operator.name}
              </p>
              {operator.legalLinks?.length ? (
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-0.5">
                  {operator.legalLinks.map(({ label, href }) => (
                    <a key={href} href={href} target="_blank" className={legal}>
                      {label}
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
