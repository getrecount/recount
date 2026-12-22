export type Trace = {
  id: string;
  name: string;
  environment: string | null;
  durationMs: number | null;
  sandbox: boolean;
  dateCreated: string;
  dateExpires: string;
  alertStatus: 'warn' | 'error' | null;
};

export type SpanType =
  | 'message'
  | 'json'
  | 'table'
  | 'http'
  | 'chart'
  | 'llm'
  | 'image'
  | 'db'
  | 'group';

export type MessageSpanOutput = {
  text?: string;
  level: 'info' | 'warn' | 'error';
};

export type DbSpanMetadata = {
  collection?: string;
  table?: string;
  queryType?: 'sql' | 'nosql';
};

export type AlertStatus = 'ok' | 'warn' | 'error';

export type SpanAlertCheck = {
  target?: string;
  // Absent when a calculation check has no number, e.g. a formula that
  // couldn't be evaluated; the target explains.
  value?: number;
};

export type SpanAlert = {
  label?: string;
  level: 'warn' | 'error';
  checks?: SpanAlertCheck[];
  status: AlertStatus;
};

type BaseSpan = {
  id: string;
  name: string;
  description: string | null;
  input: Record<string, unknown> | unknown[] | null;
  output: Record<string, unknown> | unknown[] | null;
  alerts: SpanAlert[] | null;
  durationMs: number | null;
  order: number;
  parentOrder: number | null;
  // A group is 'portal' if any span in it is.
  visibility: 'internal' | 'portal';
};

export type Span =
  | (BaseSpan & {
      type: 'db';
      metadata: DbSpanMetadata | null;
    })
  | (BaseSpan & {
      type: 'message';
      output: MessageSpanOutput | null;
      metadata: Record<string, unknown> | null;
    })
  | (BaseSpan & {
      type: 'group';
      metadata: Record<string, unknown> | unknown[] | null;
    })
  | (BaseSpan & {
      type: Exclude<SpanType, 'db' | 'message' | 'group'>;
      metadata: Record<string, unknown> | unknown[] | null;
    });

export type TraceDetail = Trace & {
  metadata: Record<string, unknown> | null;
  spans: Span[];
};
