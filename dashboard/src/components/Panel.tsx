const dotTone: Record<PanelTone, string> = {
  info: 'bg-info',
  success: 'bg-success',
  neutral: 'bg-text-muted'
};

export type PanelTone = 'info' | 'success' | 'neutral';

export default function Panel({
  label,
  tone = 'neutral',
  meta,
  actions,
  bodyClassName = 'p-4',
  footer,
  children
}: {
  label: string;
  tone?: PanelTone;
  meta?: string;
  actions?: React.ReactNode;
  bodyClassName?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="card overflow-hidden">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotTone[tone]}`}
        />
        <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-text-secondary">
          {label}
        </span>
        {meta && (
          <span className="font-mono text-[10px] uppercase tracking-wide text-text-muted">
            {meta}
          </span>
        )}
        {actions && (
          <div className="ml-auto flex items-center gap-0.5">{actions}</div>
        )}
      </div>
      <div className={bodyClassName}>{children}</div>
      {footer && (
        <div className="border-t border-border px-4 py-2.5">{footer}</div>
      )}
    </div>
  );
}
