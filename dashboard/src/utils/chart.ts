// A null point has no value (the SDKs send NaN as null): a gap in the chart.
export type ChartSeriesData = { name?: string; data: (number | null)[] };

export type ChartReferenceLineData = { value: number; label?: string };

export type ChartGroupData = {
  title?: string;
  type: 'line' | 'bar' | 'pie' | 'scatter';
  labels: string[];
  series: ChartSeriesData[];
  referenceLines?: ChartReferenceLineData[];
};

export function isChartGroup(d: unknown): d is ChartGroupData {
  if (typeof d !== 'object' || d === null || Array.isArray(d)) {
    return false;
  }
  const r = d as Record<string, unknown>;
  return (
    (r.type === 'line' ||
      r.type === 'bar' ||
      r.type === 'pie' ||
      r.type === 'scatter') &&
    Array.isArray(r.labels) &&
    Array.isArray(r.series)
  );
}
