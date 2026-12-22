export type BadgeVariant =
  'success' | 'warning' | 'danger' | 'neutral' | 'info';

const styles: Record<BadgeVariant, string> = {
  success: 'bg-success-muted text-success',
  warning: 'bg-warning-muted text-warning',
  danger: 'bg-danger-muted text-danger',
  neutral: 'bg-bg-elevated text-text-muted',
  info: 'bg-info-muted text-info'
};

export default function Badge({
  label,
  variant,
  className
}: {
  label: string;
  variant: BadgeVariant;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-control px-1.5 py-0.5 label-mono ${styles[variant]} ${className ?? ''}`}
    >
      {label}
    </span>
  );
}
