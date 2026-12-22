import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

function useScrolledDown(open: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!open || !el) {
      return;
    }
    const update = () => setScrolled(el.scrollTop > 0);
    update();
    el.addEventListener('scroll', update, { passive: true });
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      observer?.disconnect();
    };
  }, [open]);

  return { ref, scrolled };
}

export default function Modal({
  open,
  onClose,
  title,
  description,
  footer,
  size = 'md',
  children
}: {
  open: boolean;
  onClose?: () => void;
  title?: string;
  description?: ReactNode;
  footer?: ReactNode;
  // xl fits side-by-side comparisons.
  size?: 'md' | 'lg' | 'xl';
  children?: ReactNode;
}) {
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose?.();
      }
    };
    if (open) {
      document.addEventListener('keydown', handleKey);
    }
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  const { ref: scrollRef, scrolled } = useScrolledDown(open);
  const titleId = useId();

  if (!open) {
    return null;
  }

  // Only the body scrolls. The title gets a rule once content scrolls under it.
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4 py-8 sm:px-6 sm:py-16">
      <div
        className="modal-backdrop absolute inset-0 bg-black/50 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={`modal-panel relative z-10 w-full ${size === 'xl' ? 'max-w-4xl' : size === 'lg' ? 'max-w-xl' : 'max-w-md'} flex max-h-full flex-col overflow-hidden rounded-surface border border-border bg-bg-surface shadow-2xl`}
      >
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-4 top-4 z-10 rounded-control p-1.5 text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
          >
            <X size={16} />
          </button>
        )}
        {title && (
          <div
            className={`shrink-0 border-b px-6 pt-6 transition-colors ${onClose ? 'pr-14' : ''} ${children ? 'pb-4' : 'pb-6'} ${scrolled ? 'border-border' : 'border-transparent'}`}
          >
            <h2
              id={titleId}
              className="text-base font-semibold tracking-tight text-text-primary"
            >
              {title}
            </h2>
            {description && (
              <div className="mt-1 text-sm text-text-muted">{description}</div>
            )}
          </div>
        )}
        {children && (
          <div
            ref={scrollRef}
            className={`min-h-0 overflow-y-auto px-6 pb-6 ${title ? 'pt-0.5' : 'pt-6'}`}
          >
            {children}
          </div>
        )}
        {footer && (
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-border bg-bg-muted px-6 py-4 sm:flex-row sm:justify-end sm:gap-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
