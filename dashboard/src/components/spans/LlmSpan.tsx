import CodeBlock from '@/components/CodeBlock';
import Panel from '@/components/Panel';
import { isRedacted } from '@/utils/format';

const REDACTED_TEXT = '******';

// Non-text values (none since SDK 1.0) show as JSON rather than breaking the page.
function shownText(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  if (isRedacted(value)) {
    return REDACTED_TEXT;
  }
  if (value === null || value === undefined) {
    return '';
  }
  return JSON.stringify(value);
}

const roleTone: Record<string, string> = {
  system: 'bg-warning',
  user: 'bg-info',
  assistant: 'bg-success',
  tool: 'bg-text-muted'
};

function LlmMessage({ role, content }: { role: string; content: unknown }) {
  return (
    <div className="flex gap-2.5">
      <span
        className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${roleTone[role] ?? 'bg-text-muted'}`}
      />
      <div className="min-w-0 flex-1">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
          {role}
        </span>
        <pre className="mt-1 overflow-hidden whitespace-pre-wrap break-all text-xs text-text-secondary">
          {shownText(content)}
        </pre>
      </div>
    </div>
  );
}

export function LlmInput({
  data,
  showLabel = false
}: {
  data: unknown;
  showLabel?: boolean;
}) {
  const d = data as Record<string, unknown>;
  const system =
    d.system !== undefined && d.system !== null
      ? [{ role: 'system', content: d.system }]
      : [];
  const prompt =
    typeof d.prompt === 'string' || isRedacted(d.prompt)
      ? shownText(d.prompt)
      : null;
  const messages = Array.isArray(d.messages)
    ? [...system, ...(d.messages as { role: string; content: unknown }[])]
    : isRedacted(d.messages)
      ? [...system, { role: 'messages', content: d.messages }]
      : system.length
        ? // A system prompt with a plain prompt: shown as the user's turn.
          [
            ...system,
            ...(prompt !== null ? [{ role: 'user', content: prompt }] : [])
          ]
        : null;
  const provider = typeof d.provider === 'string' ? d.provider : null;
  const model = typeof d.model === 'string' ? d.model : null;

  const body = messages ? (
    <div className="space-y-3">
      {messages.map((msg, i) => (
        <LlmMessage key={i} role={String(msg.role)} content={msg.content} />
      ))}
    </div>
  ) : prompt !== null ? (
    <pre className="overflow-hidden whitespace-pre-wrap break-all text-xs text-text-secondary">
      {prompt}
    </pre>
  ) : null;

  const meta = [provider, model].filter(Boolean).join(' · ') || undefined;

  if (body === null && meta === undefined) {
    return null;
  }

  // Without a panel header, provider/model still have to show.
  if (!showLabel) {
    return (
      <div>
        {meta && (
          <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-text-muted">
            {meta}
          </p>
        )}
        {body}
      </div>
    );
  }
  return (
    <Panel label="prompt" tone="info" meta={meta}>
      {body}
    </Panel>
  );
}

export function LlmOutput({
  data,
  showLabel = false
}: {
  data: unknown;
  showLabel?: boolean;
}) {
  const d = data as Record<string, unknown>;
  const response = d.response;

  if (response == null) {
    return null;
  }

  if (isRedacted(response)) {
    const text = (
      <pre className="text-xs text-text-secondary">{REDACTED_TEXT}</pre>
    );
    return showLabel ? (
      <Panel label="response" tone="success">
        {text}
      </Panel>
    ) : (
      <div>{text}</div>
    );
  }

  if (typeof response !== 'string') {
    return (
      <CodeBlock
        code={JSON.stringify(response, null, 2)}
        language="json"
        label={showLabel ? 'response' : undefined}
        tone="success"
      />
    );
  }

  const text = (
    <pre className="overflow-hidden whitespace-pre-wrap break-all text-xs text-text-secondary">
      {response}
    </pre>
  );

  if (!showLabel) {
    return <div>{text}</div>;
  }
  return (
    <Panel label="response" tone="success">
      {text}
    </Panel>
  );
}
