import { format, parseISO } from 'date-fns';

import {
  dayLabelEvery,
  describeDay,
  type DayCount
} from '@/utils/portalStatus';

// 1, 2, 5, 10, 20, 50...
function niceStep(max: number): number {
  const rough = max / 4;
  const pow = 10 ** Math.floor(Math.log10(Math.max(rough, 1)));
  return [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? pow;
}

const series = [
  { key: 'ok', label: 'Completed', color: 'bg-accent' },
  { key: 'warnCount', label: 'Warning', color: 'bg-warning' },
  { key: 'errorCount', label: 'Failed', color: 'bg-danger' }
] as const;

export function DailyChartLegend({ days }: { days: DayCount[] }) {
  const present = series.filter(
    (s) => s.key === 'ok' || days.some((d) => d[s.key] > 0)
  );
  return (
    <div className="flex gap-4 text-[13px] text-text-secondary">
      {present.map((s) => (
        <span key={s.key} className="flex items-center gap-1.5">
          <span aria-hidden className={`size-2.5 rounded-[3px] ${s.color}`} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

// Plain HTML rather than a chart library, so the type stays crisp at any
// width. `today` is in the project's timezone.
export default function DailyChart({
  days,
  today
}: {
  days: DayCount[];
  today: string;
}) {
  const max = Math.max(1, ...days.map((d) => d.total));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) {
    ticks.push(v);
  }
  const labelEvery = dayLabelEvery(days.length);
  const pct = (n: number) => `${(n / top) * 100}%`;

  return (
    <figure className="mt-5">
      <div className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2">
        <div
          aria-hidden
          className="relative h-56 text-right text-xs text-text-muted"
        >
          {ticks.map((v) => (
            <span
              key={v}
              className="absolute right-0 translate-y-1/2"
              style={{ bottom: pct(v) }}
            >
              {v.toLocaleString()}
            </span>
          ))}
        </div>
        <div className="relative h-56">
          {ticks.map((v) => (
            <div
              key={v}
              aria-hidden
              className={`absolute inset-x-0 border-t ${v === 0 ? 'border-border-strong' : 'border-dashed border-border'}`}
              style={{ bottom: pct(v) }}
            />
          ))}
          <ol
            aria-label="Runs per day"
            className="relative grid h-full items-end"
            style={{
              gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`
            }}
          >
            {days.map((d) => {
              const label = describeDay(d, today);
              return (
                <li
                  key={d.date}
                  title={label}
                  className="group relative flex h-full flex-col items-center justify-end"
                >
                  <span className="sr-only">{label}</span>
                  {d.total > 0 && days.length <= 14 && (
                    <span
                      aria-hidden
                      className="mb-1.5 text-xs font-semibold text-text-secondary"
                    >
                      {d.total.toLocaleString()}
                    </span>
                  )}
                  <div
                    aria-hidden
                    className="flex w-[62%] max-w-11 shrink-0 flex-col-reverse overflow-hidden rounded-t-control transition-opacity group-hover:opacity-80"
                    style={{ height: pct(d.total) }}
                  >
                    {series.map((s) => (
                      <span
                        key={s.key}
                        className={s.color}
                        style={{
                          height: d.total ? `${(d[s.key] / d.total) * 100}%` : 0
                        }}
                      />
                    ))}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
        <div />
        <div
          aria-hidden
          className="mt-2 grid text-center text-xs text-text-muted"
          style={{
            gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`
          }}
        >
          {days.map((d, i) => (
            // The last ends at the chart's edge, so it stays on the page.
            <span
              key={d.date}
              className={`flex whitespace-nowrap ${i === days.length - 1 ? 'justify-end' : 'justify-center'}`}
            >
              {(days.length - 1 - i) % labelEvery === 0
                ? format(parseISO(d.date), 'd MMM')
                : ''}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
