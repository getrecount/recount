export default function PortalDetailSection({
  title,
  subtitle,
  action,
  children
}: {
  title: string;
  subtitle: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-text-primary">{title}</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-text-muted">
            {subtitle}
          </p>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function SectionEmpty({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-surface border border-dashed border-border-strong px-4 py-6 text-center text-sm text-text-muted">
      {children}
    </p>
  );
}
