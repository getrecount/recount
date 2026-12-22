import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts';

import { usePageChrome } from './PageHeader';

export type TraceStatusChartDatum = {
  // Axis label, already formatted.
  date: string;
  ok: number;
  warn: number;
  error: number;
};

// Per-day trace counts stacked by alert status.
export default function TraceStatusChart({
  data
}: {
  data: TraceStatusChartDatum[];
}) {
  // A portal's legend only names what's in the chart.
  const portal = usePageChrome() === 'portal';
  const okColor = 'var(--color-chart-ok)';
  const legend = [
    { key: 'ok', label: portal ? 'Completed' : 'Ok', color: okColor },
    {
      key: 'warn',
      label: portal ? 'Warning' : 'Warn',
      color: 'var(--color-chart-warn)'
    },
    {
      key: 'error',
      label: portal ? 'Failed' : 'Error',
      color: 'var(--color-chart-error)'
    }
  ] as const;
  const label = Object.fromEntries(
    legend.map((l) => [l.key, l.label])
  ) as Record<(typeof legend)[number]['key'], string>;
  const shown = portal
    ? legend.filter((l) => l.key === 'ok' || data.some((d) => d[l.key] > 0))
    : legend;
  return (
    <ResponsiveContainer width="100%" height={200}>
      <BarChart data={data} maxBarSize={portal ? 22 : 18}>
        <CartesianGrid vertical={false} stroke="var(--color-border)" />
        <XAxis
          dataKey="date"
          tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }}
          axisLine={false}
          tickLine={false}
          width={36}
          allowDecimals={false}
          // Four ticks land on round steps where five split the range oddly.
          tickCount={4}
        />
        <Tooltip
          contentStyle={{
            background: 'var(--color-bg-overlay)',
            border: '1px solid var(--color-border)',
            borderRadius: 6,
            fontSize: 12
          }}
          cursor={{ fill: 'var(--color-accent)', opacity: 0.06 }}
        />
        <Legend
          content={() => (
            <div className="flex justify-center gap-4 pt-2">
              {shown.map(({ label, color }) => (
                <span
                  key={label}
                  className="flex items-center gap-1.5 text-xs text-text-secondary"
                >
                  <span
                    style={{
                      background: color,
                      width: 10,
                      height: 10,
                      borderRadius: 2,
                      display: 'inline-block'
                    }}
                  />
                  {label}
                </span>
              ))}
            </div>
          )}
        />
        <Bar
          dataKey="ok"
          name={label.ok}
          stackId="a"
          fill={okColor}
          stroke="var(--color-bg-surface)"
          strokeWidth={1}
          radius={0}
        />
        <Bar
          dataKey="warn"
          name={label.warn}
          stackId="a"
          fill="var(--color-chart-warn)"
          stroke="var(--color-bg-surface)"
          strokeWidth={1}
          radius={0}
        />
        <Bar
          dataKey="error"
          name={label.error}
          stackId="a"
          fill="var(--color-chart-error)"
          stroke="var(--color-bg-surface)"
          strokeWidth={1}
          radius={[3, 3, 0, 0]}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}
