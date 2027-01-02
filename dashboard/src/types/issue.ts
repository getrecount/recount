import type { SpanAlertCheck } from './trace';

export type IssueStatus = 'open' | 'resolved' | 'muted';

export type Issue = {
  id: string;
  // 'ingest': the workflow's traces are being rejected.
  kind: 'alert' | 'ingest';
  environment: string | null;
  // The workflow (trace name).
  name: string;
  level: 'warn' | 'error';
  label: string;
  status: IssueStatus;
  runCount: number;
  firstSeen: string;
  lastSeen: string;
  // When someone last changed its status.
  dateActioned: string | null;
  // When it happened again after being resolved, until its status is changed.
  dateReopened: string | null;
};

export type IssueRun = {
  id: number;
  // None for a rejected trace.
  trace: string | null;
  dateCreated: string;
  durationMs: number | null;
  metadata: Record<string, unknown> | null;
  // The first few places it was raised, of `alertCount`.
  alerts: {
    spanId: string;
    spanName: string;
    label: string;
    // The first few, of `checkCount`.
    checks: SpanAlertCheck[];
    checkCount: number;
  }[];
  alertCount: number;
};

export type IssueEvent = {
  id: number;
  // 'recurred' reopened it by itself; the rest are by people.
  type:
    'commented' | 'resolved' | 'muted' | 'unmuted' | 'reopened' | 'recurred';
  // Null if it recurred, or once their account is gone.
  author: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null;
  mine: boolean;
  // What a comment says.
  body: string | null;
  dateCreated: string;
};

export type IssueDetail = Issue & {
  // The latest whose traces are kept.
  runs: IssueRun[];
  // Kept runs a day, oldest first, including days without any.
  dailyRuns: { date: string; count: number }[];
  // Newest first.
  events: IssueEvent[];
};
