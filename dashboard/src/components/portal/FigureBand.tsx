import { portalPanelClass } from './panel';

export type BandFigure = {
  label: string;
  value: string;
  note: string;
  // quiet for a zero that needs no notice.
  tone?: 'danger' | 'warning' | 'quiet';
};

const toneClass = {
  danger: 'text-danger',
  warning: 'text-warning',
  quiet: 'text-text-muted'
} as const;

// Always four figures, which the rules are drawn for.
export default function FigureBand({
  label,
  figures
}: {
  label: string;
  figures: [BandFigure, BandFigure, BandFigure, BandFigure];
}) {
  return (
    <section
      aria-label={label}
      className={`${portalPanelClass} grid grid-cols-2 sm:grid-cols-4`}
    >
      {/* Keyed by index: a label can change with its figure. */}
      {figures.map((f, i) => (
        <div
          key={i}
          className="min-w-0 border-border px-4 py-3.5 even:border-l [&:nth-child(n+3)]:border-t sm:px-5 sm:[&:nth-child(n+2)]:border-l sm:[&:nth-child(n+3)]:border-t-0"
        >
          <div className="text-[13px] text-text-secondary">{f.label}</div>
          <div
            className={`mt-1 truncate text-[26px] font-semibold leading-tight tracking-[-0.03em] ${f.tone ? toneClass[f.tone] : 'text-text-primary'}`}
          >
            {f.value}
          </div>
          <p className="mt-0.5 text-xs leading-snug text-text-muted">
            {f.note}
          </p>
        </div>
      ))}
    </section>
  );
}
