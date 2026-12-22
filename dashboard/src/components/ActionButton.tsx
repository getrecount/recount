import { type ReactNode } from 'react';

export function ActionButton({
  onClick,
  icon,
  label
}: {
  onClick: () => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 rounded-control border border-border bg-bg-elevated px-2.5 py-1 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-overlay hover:text-text-primary"
    >
      {icon}
      {label}
    </button>
  );
}
