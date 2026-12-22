export default function EnvironmentBadge({
  environment,
  className
}: {
  environment: string;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-control bg-text-primary/[0.06] px-1.5 py-0.5 label-mono text-text-secondary ring-1 ring-inset ring-border ${className ?? ''}`}
    >
      {environment}
    </span>
  );
}
