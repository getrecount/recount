import type { CSSProperties } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  BarChart,
  PieChart,
  Line,
  Bar,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine
} from 'recharts';

import type { ChartSeriesData, ChartGroupData } from '@/utils/chart';
import { isChartGroup } from '@/utils/chart';

// --color-chart-1..8 in index.css.
const CHART_PALETTE = Array.from(
  { length: 8 },
  (_, i) => `var(--color-chart-${i + 1})`
);

function generateColors(count: number): string[] {
  return Array.from(
    { length: count },
    (_, i) => CHART_PALETTE[i % CHART_PALETTE.length]
  );
}

function ReferenceLabel({
  viewBox,
  value
}: {
  viewBox?: { x: number; y: number };
  value: string;
}) {
  if (!viewBox) {
    return null;
  }
  const { x, y } = viewBox;
  const h = 14;
  const above = y > h + 6;
  const rectY = above ? y - h - 3 : y + 3;
  const textY = above ? y - 5 : y + h - 2;
  return (
    <g>
      <rect
        x={x + 6}
        y={rectY}
        width={value.length * 5.5 + 12}
        height={h}
        rx={2}
        fill="var(--color-bg-elevated)"
        fillOpacity={0.85}
      />
      <text
        x={x + 12}
        y={textY}
        fontSize={10}
        fontWeight={500}
        fill="var(--color-warning)"
        fillOpacity={0.8}
      >
        {value}
      </text>
    </g>
  );
}

function MultilineTick({
  x,
  y,
  payload
}: {
  x?: number | string;
  y?: number | string;
  payload?: { value: string };
}) {
  if (!payload) {
    return null;
  }
  const lines = payload.value.split('\n');
  return (
    <g transform={`translate(${x},${y})`}>
      {lines.map((line, i) => (
        <text
          key={i}
          x={0}
          y={0}
          dy={i * 12 + 10}
          textAnchor="middle"
          {...axisTick}
        >
          {line}
        </text>
      ))}
    </g>
  );
}

function seriesKey(s: ChartSeriesData, i: number): string {
  return s.name ?? `series_${i}`;
}

function toCartesianData(group: ChartGroupData): Record<string, unknown>[] {
  return group.labels.map((label, li) => {
    const point: Record<string, unknown> = { name: label };
    group.series.forEach((s, si) => {
      point[seriesKey(s, si)] = s.data[li] ?? null;
    });
    return point;
  });
}

const tooltipStyle: CSSProperties = {
  background: 'var(--color-bg-elevated)',
  border: '1px solid var(--color-border)',
  borderRadius: 6,
  fontSize: 12,
  color: 'var(--color-text-secondary)'
};

const legendStyle: CSSProperties = {
  fontSize: 11,
  color: 'var(--color-text-secondary)'
};

const axisTick = { fill: 'var(--color-text-muted)', fontSize: 11 };

function PieChartBlock({ group }: { group: ChartGroupData }) {
  const firstSeries = group.series[0];
  if (!firstSeries) {
    return null;
  }
  const pieData = group.labels.map((name, i) => ({
    name,
    value: firstSeries.data[i] ?? 0
  }));
  const colors = generateColors(pieData.length);
  return (
    <ResponsiveContainer width="100%" height={220}>
      <PieChart>
        <Pie
          data={pieData}
          dataKey="value"
          nameKey="name"
          cx="50%"
          cy="50%"
          outerRadius={85}
          labelLine={false}
          label={({ name, percent }: { name?: string; percent?: number }) => {
            const pct = percent ?? 0;
            return pct > 0.05 ? `${name ?? ''} ${(pct * 100).toFixed(0)}%` : '';
          }}
        >
          {pieData.map((_, i) => (
            <Cell key={i} fill={colors[i]} />
          ))}
        </Pie>
        <Tooltip contentStyle={tooltipStyle} />
        <Legend wrapperStyle={legendStyle} />
      </PieChart>
    </ResponsiveContainer>
  );
}

const MIN_BAR_WIDTH = 100;

function BarChartBlock({
  group,
  showLegend
}: {
  group: ChartGroupData;
  showLegend: boolean;
}) {
  const data = toCartesianData(group);
  const minWidth =
    group.labels.length * MIN_BAR_WIDTH * Math.max(group.series.length, 1);
  return (
    <div className="overflow-x-auto">
      <div style={{ minWidth }}>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={data} barCategoryGap="30%">
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="var(--color-border)"
              vertical={false}
            />
            <XAxis
              dataKey="name"
              tick={(props) => <MultilineTick {...props} />}
              axisLine={false}
              tickLine={false}
              height={40}
              interval={0}
            />
            <YAxis
              tick={axisTick}
              axisLine={false}
              tickLine={false}
              width={36}
            />
            <Tooltip
              contentStyle={tooltipStyle}
              cursor={{ fill: 'var(--color-bg-overlay)' }}
            />
            {showLegend && <Legend wrapperStyle={legendStyle} />}
            {(() => {
              const colors = generateColors(group.series.length);
              return group.series.map((s, si) => (
                <Bar
                  key={seriesKey(s, si)}
                  dataKey={seriesKey(s, si)}
                  fill={colors[si]}
                  radius={[2, 2, 0, 0]}
                />
              ));
            })()}
            {group.referenceLines?.map((rl, i) => (
              <ReferenceLine
                key={i}
                y={rl.value}
                stroke="var(--color-warning)"
                strokeWidth={2}
                strokeOpacity={0.5}
                strokeDasharray="6 3"
                ifOverflow="extendDomain"
                label={
                  rl.label
                    ? (props: { viewBox?: { x: number; y: number } }) => (
                        <ReferenceLabel
                          viewBox={props.viewBox}
                          value={rl.label!}
                        />
                      )
                    : undefined
                }
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function LineChartBlock({
  group,
  showLegend,
  isScatter
}: {
  group: ChartGroupData;
  showLegend: boolean;
  isScatter: boolean;
}) {
  const data = toCartesianData(group);
  const minWidth = group.labels.length * MIN_BAR_WIDTH;
  return (
    <div className="overflow-x-auto">
      <div style={{ minWidth }}>
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={data}>
            <CartesianGrid
              strokeDasharray="3 3"
              stroke="var(--color-border)"
              vertical={false}
            />
            <XAxis
              dataKey="name"
              tick={(props) => <MultilineTick {...props} />}
              axisLine={false}
              tickLine={false}
              height={40}
              interval={0}
            />
            <YAxis
              tick={axisTick}
              axisLine={false}
              tickLine={false}
              width={36}
            />
            <Tooltip contentStyle={tooltipStyle} />
            {showLegend && <Legend wrapperStyle={legendStyle} />}
            {(() => {
              const colors = generateColors(group.series.length);
              return group.series.map((s, i) => (
                <Line
                  key={seriesKey(s, i)}
                  dataKey={seriesKey(s, i)}
                  stroke={colors[i]}
                  strokeWidth={isScatter ? 0 : 2}
                  dot={isScatter ? { r: 4, fill: colors[i] } : false}
                  activeDot={{ r: 5 }}
                  type="monotone"
                />
              ));
            })()}
            {group.referenceLines?.map((rl, i) => (
              <ReferenceLine
                key={i}
                y={rl.value}
                stroke="var(--color-warning)"
                strokeWidth={2}
                strokeOpacity={0.5}
                strokeDasharray="6 3"
                ifOverflow="extendDomain"
                label={
                  rl.label
                    ? (props: { viewBox?: { x: number; y: number } }) => (
                        <ReferenceLabel
                          viewBox={props.viewBox}
                          value={rl.label!}
                        />
                      )
                    : undefined
                }
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function SingleChart({ group }: { group: ChartGroupData }) {
  const showLegend =
    group.series.length > 1 || group.series.some((s) => s.name);

  return (
    <div className="overflow-hidden rounded border border-border">
      {group.title && (
        <div className="border-b border-border bg-bg-elevated px-3 py-2 text-xs font-semibold text-text-primary">
          {group.title}
        </div>
      )}
      <div className="p-3">
        {group.type === 'pie' ? (
          <PieChartBlock group={group} />
        ) : group.type === 'bar' ? (
          <BarChartBlock group={group} showLegend={showLegend} />
        ) : (
          <LineChartBlock
            group={group}
            showLegend={showLegend}
            isScatter={group.type === 'scatter'}
          />
        )}
      </div>
    </div>
  );
}

export default function ChartBlock({ data }: { data: unknown }) {
  const d = data as Record<string, unknown>;

  if (Array.isArray(data) && (data as unknown[]).every(isChartGroup)) {
    return (
      <div className="space-y-3">
        {(data as ChartGroupData[]).map((group, i) => (
          <SingleChart key={i} group={group} />
        ))}
      </div>
    );
  }

  if (Array.isArray(d?.charts) && (d.charts as unknown[]).every(isChartGroup)) {
    return (
      <div className="space-y-3">
        {(d.charts as ChartGroupData[]).map((group, i) => (
          <SingleChart key={i} group={group} />
        ))}
      </div>
    );
  }

  if (isChartGroup(d)) {
    return <SingleChart group={d} />;
  }

  return null;
}
