import { useState } from 'react';

import CodeBlock from '@/components/CodeBlock';
import KeyValueTable from '@/components/KeyValueTable';
import Panel, { type PanelTone } from '@/components/Panel';
import { isRedacted, jsonWithRedacted } from '@/utils/format';

const TRUNCATE_AT = 120;

function HeaderValue({ value }: { value: string }) {
  const [expanded, setExpanded] = useState(false);
  const long = value.length > TRUNCATE_AT;
  if (!long) {
    return <span className="break-all text-text-primary">{value}</span>;
  }
  return (
    <span className="break-all text-text-primary">
      {expanded ? value : `${value.slice(0, TRUNCATE_AT)}…`}
      <button
        onClick={() => setExpanded((v) => !v)}
        className="ml-1 text-text-muted underline underline-offset-2 hover:text-text-primary"
      >
        {expanded ? 'less' : 'more'}
      </button>
    </span>
  );
}

function HttpHeaderTable({ headers }: { headers: Record<string, unknown> }) {
  const entries = Object.entries(headers);
  return (
    <div className="text-xs">
      {entries.map(([key, value], i) => (
        <div
          key={key}
          className={`flex min-h-7 items-start gap-4 px-3 py-1.5 ${i % 2 === 0 ? '' : 'bg-bg-elevated'}`}
        >
          <span className="w-44 shrink-0 font-mono text-text-muted">{key}</span>
          {isRedacted(value) ? (
            <span className="font-mono text-text-muted">******</span>
          ) : (
            <HeaderValue value={String(value ?? '')} />
          )}
        </div>
      ))}
    </div>
  );
}

function HttpBody({
  label,
  tone,
  contentType,
  body
}: {
  label: string;
  tone: PanelTone;
  contentType: string | null;
  body: unknown;
}) {
  if (contentType === 'form' && typeof body === 'object') {
    return (
      <Panel label={label} tone={tone}>
        <KeyValueTable data={body as Record<string, string>} />
      </Panel>
    );
  }
  if (contentType === 'text') {
    return (
      <Panel label={label} tone={tone}>
        <pre className="overflow-hidden whitespace-pre-wrap break-all text-xs text-text-secondary">
          {String(body)}
        </pre>
      </Panel>
    );
  }
  return (
    <CodeBlock
      code={jsonWithRedacted(body)}
      language="json"
      label={label}
      tone={tone}
    />
  );
}

function HttpSection({
  data,
  kind,
  tone
}: {
  data: unknown;
  kind: 'Request' | 'Response';
  tone: PanelTone;
}) {
  const d = data as Record<string, unknown>;
  const headers = d.headers as Record<string, unknown> | undefined;
  const contentType = (d.content_type as string | null) ?? null;
  const body = d.body;
  const hasHeaders = !!headers && Object.keys(headers).length > 0;

  if (!hasHeaders && body == null) {
    return null;
  }

  return (
    <div className="space-y-3">
      {hasHeaders && (
        <Panel label={`${kind} Headers`} tone={tone} bodyClassName="py-1">
          <HttpHeaderTable headers={headers} />
        </Panel>
      )}
      {body != null && (
        <HttpBody
          label={`${kind} Body`}
          tone={tone}
          contentType={contentType}
          body={body}
        />
      )}
    </div>
  );
}

export function HttpRequest({ data }: { data: unknown }) {
  return <HttpSection data={data} kind="Request" tone="info" />;
}

export function HttpResponse({ data }: { data: unknown }) {
  return <HttpSection data={data} kind="Response" tone="success" />;
}
