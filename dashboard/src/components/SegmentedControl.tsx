import type { ReactNode } from 'react';

import { usePageChrome } from './PageHeader';

export type Segment<T> = {
  value: T;
  label: ReactNode;
  // For terse labels ("7d").
  ariaLabel?: string;
};

// For extra items in the track beside the segments (the period picker's calendar).
export function segmentClassName(
  portal: boolean,
  active: boolean,
  padding = 'px-3'
): string {
  return portal
    ? `rounded-[2px] ${padding} py-1 text-[13px] font-medium transition-colors ${
        active
          ? 'bg-bg-surface text-text-primary shadow-[0_0_0_1px_var(--color-border),0_1px_2px_rgb(0_0_0/0.08)]'
          : 'text-text-secondary hover:text-text-primary'
      }`
    : `rounded-[2px] ${padding} py-1 text-sm leading-5 font-medium transition-colors ${
        active
          ? 'bg-bg-raised text-text-primary shadow-[0_1px_2px_rgb(0_0_0/0.25)]'
          : 'text-text-muted hover:text-text-primary'
      }`;
}

export default function SegmentedControl<
  T extends string | number | undefined
>({
  segments,
  value,
  onChange,
  label,
  children
}: {
  segments: Segment<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  children?: ReactNode;
}) {
  const portal = usePageChrome() === 'portal';
  return (
    <div
      role="group"
      aria-label={label}
      className={`inline-flex gap-0.5 rounded-control p-[3px] ${portal ? 'bg-text-primary/[0.05]' : 'border border-border-strong bg-bg-input'}`}
    >
      {segments.map((s) => {
        const active = s.value === value;
        return (
          <button
            key={String(s.value)}
            type="button"
            aria-pressed={active}
            aria-label={s.ariaLabel}
            onClick={() => onChange(s.value)}
            className={segmentClassName(portal, active)}
          >
            {s.label}
          </button>
        );
      })}
      {children}
    </div>
  );
}
