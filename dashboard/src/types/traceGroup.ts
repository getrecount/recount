export type TraceGroupWindowCounts = {
  total: number;
  errorCount: number;
  warnCount: number;
};

export type TraceGroup = TraceGroupWindowCounts & {
  name: string;
  environment: string | null;
  topReason: string | null;
  p50DurationMs: number | null;
  p95DurationMs: number | null;
  lastSeen: string;
  // Tells an ongoing issue from a past one. Null for days rolled up before
  // this was kept.
  lastStatus: 'ok' | TraceGroupRunStatus | null;
  trend: TraceGroupWindowCounts;
};

export type DailyTraceStat = TraceGroupWindowCounts & {
  date: string;
  totalSpans: number;
};

// One UTC day of a single group's runs (days with none are omitted).
export type TraceGroupDay = TraceGroupWindowCounts & {
  date: string;
  p50DurationMs: number | null;
  p95DurationMs: number | null;
};

export type TraceGroupTag = {
  key: string;
  // Runs that have the key.
  total: number;
  distinct: number;
  values: { value: string; count: number }[];
};

export type TraceGroupSummary = {
  // null once every run in the range has expired or been deleted.
  group: TraceGroup | null;
  daily: TraceGroupDay[];
  tags: TraceGroupTag[];
};

export type TraceGroupRunStatus = 'error' | 'warn';

export type TraceGroupRun = {
  id: string;
  durationMs: number | null;
  metadata: Record<string, unknown> | null;
  dateCreated: string;
  dateExpires: string;
  alertStatus: TraceGroupRunStatus | null;
  reason: string | null;
};
