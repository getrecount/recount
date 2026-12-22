import { type ReactNode } from 'react';

export function PanelIconBadge({
  bg,
  children
}: {
  bg: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${bg}`}
    >
      {children}
    </div>
  );
}

// Sticky, so it fills with --pane-bg; the blur hides what scrolls under it.
export function PanelHeader({
  icon,
  title,
  description,
  meta,
  actions
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="sticky top-0 z-10 border-b border-border bg-(--pane-bg,var(--color-bg-surface)) px-5 py-3.5 backdrop-blur-md">
      <div className="flex items-start gap-2">
        {icon && <div className="mt-0.5 shrink-0">{icon}</div>}
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold tracking-tight text-text-primary">
          {title}
        </h3>
        {actions && (
          <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
        )}
      </div>
      {description && (
        <p className="mt-1 text-xs leading-snug text-text-muted">
          {description}
        </p>
      )}
      {meta && <div className="mt-2">{meta}</div>}
    </div>
  );
}
