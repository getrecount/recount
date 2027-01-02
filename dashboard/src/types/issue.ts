export type IssueStatus = 'open' | 'resolved' | 'muted';

export type IssueUser = {
  firstName: string | null;
  lastName: string | null;
  email: string;
};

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
  // Who last resolved, muted or reopened it. Kept when it reopens by itself.
  actionBy: IssueUser | null;
  dateActioned: string | null;
  note: string | null;
  // Set when it happened again after being resolved.
  dateReopened: string | null;
};

export type IssueDetail = Issue & {
  // The latest whose traces are kept. No trace for a rejected one.
  runs: { id: number; trace: string | null; dateCreated: string }[];
};
