import { useCallback, useEffect, useRef, useState } from 'react';
import { Menu } from 'lucide-react';

import PortalHomeMark from '@/components/portal/PortalHomeMark';
import PortalSidebar from '@/components/portal/PortalSidebar';

// Below lg, opens the sidebar as a drawer.
export default function PortalMobileNav() {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    drawerRef.current?.querySelector<HTMLElement>('a[href]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  return (
    <>
      {/* h-14 including its border - TraceDetailPage sizes itself to the
          viewport less exactly this below lg. */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-bg-base/85 px-4 backdrop-blur-md lg:hidden">
        <button
          ref={buttonRef}
          type="button"
          aria-label="Open menu"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="-ml-1.5 flex size-9 items-center justify-center rounded-control text-text-secondary transition-colors hover:bg-text-primary/[0.05] hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Menu size={18} aria-hidden />
        </button>
        <PortalHomeMark />
      </header>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            aria-hidden
            onClick={close}
            className="absolute inset-0 bg-black/30"
          />
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r border-border bg-bg-surface shadow-xl"
          >
            <PortalSidebar onNavigate={close} />
          </div>
        </div>
      )}
    </>
  );
}
