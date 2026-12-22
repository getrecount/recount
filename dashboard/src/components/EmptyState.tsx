import type { ReactNode } from 'react';

// A faint preview of the content to come. 'none' for errors and other
// states that aren't about missing content.
export type EmptyStateGhost = 'rows' | 'cards' | 'none';

type Props = {
  // Plain words, never a figure the page can't back up.
  status?: ReactNode;
  // A green dot, for an empty that's good news (nothing failed).
  tone?: 'ok';
  title: string;
  description: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  ghost?: EmptyStateGhost;
  className?: string;
};

// Varied so the ghost reads as a table rather than one shape repeated.
const ROW_BARS = [
  ['60%', '75%', '85%', '100%'],
  ['80%', '55%', '70%', '100%'],
  ['50%', '70%', '45%', '100%']
];
const CARD_BARS = [
  ['50%', '80%', '65%'],
  ['40%', '75%', '55%'],
  ['55%', '70%', '60%']
];

// All ink and hairlines, so it sits on a portal's brand as well as the dashboard.
export default function EmptyState({
  status,
  tone,
  title,
  description,
  action,
  children,
  ghost = 'rows',
  className
}: Props) {
  return (
    <div className={`flex flex-col gap-7 py-6 ${className ?? ''}`}>
      <div className="flex max-w-xl flex-col items-start">
        {status && (
          <p className="mb-2.5 flex items-center gap-2 font-mono text-[11px] text-text-muted">
            {tone === 'ok' && (
              <span
                aria-hidden
                className="h-1.5 w-1.5 rounded-full bg-success shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-success)_18%,transparent)]"
              />
            )}
            {status}
          </p>
        )}
        <h2 className="text-balance text-2xl font-semibold leading-tight tracking-[-0.035em] text-text-primary">
          {title}
        </h2>
        <p className="mt-1.5 max-w-[56ch] text-sm leading-relaxed text-text-secondary">
          {description}
        </p>
        {action && (
          <div className="mt-4 flex flex-wrap items-center gap-2">{action}</div>
        )}
      </div>
      {children}
      {ghost === 'rows' && <GhostRows />}
      {ghost === 'cards' && <GhostCards />}
    </div>
  );
}

const fade =
  '[mask-image:linear-gradient(to_bottom,#000_20%,transparent)] pointer-events-none select-none';

const bar = 'block h-[7px] rounded bg-text-primary/[0.07]';

function GhostRows() {
  return (
    <div
      aria-hidden
      className={`border-t border-dashed border-text-primary/10 ${fade}`}
    >
      {ROW_BARS.map((widths, i) => (
        <div
          key={i}
          className="grid grid-cols-[14px_minmax(0,1.2fr)_minmax(0,0.9fr)] items-center gap-5 border-b border-dashed border-text-primary/10 px-1 py-3.5 sm:grid-cols-[14px_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,1.4fr)_70px]"
        >
          <span className="h-3.5 w-3.5 rounded ring-[1.5px] ring-inset ring-text-primary/10" />
          {widths.map((w, j) => (
            <span
              key={j}
              className={`${bar} ${j >= 2 ? 'max-sm:hidden' : ''}`}
              style={{ width: w }}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

function GhostCards() {
  return (
    <div
      aria-hidden
      className={`grid grid-cols-2 gap-3 sm:grid-cols-3 ${fade}`}
    >
      {CARD_BARS.map((widths, i) => (
        <div
          key={i}
          className={`flex h-28 flex-col gap-2.5 rounded-surface border border-dashed border-text-primary/12 p-4 ${i === 2 ? 'max-sm:hidden' : ''}`}
        >
          {widths.map((w, j) => (
            <span key={j} className={bar} style={{ width: w }} />
          ))}
        </div>
      ))}
    </div>
  );
}
