import CodeBlock from '@/components/CodeBlock';
import Panel from '@/components/Panel';
import { isRedacted, jsonWithRedacted } from '@/utils/format';

export function DbQuery({
  input,
  isSql,
  showLabel
}: {
  input: Record<string, unknown> | unknown[];
  isSql: boolean;
  showLabel: boolean;
}) {
  const obj = !Array.isArray(input) ? input : null;
  const sqlQuery = isSql && typeof obj?.query === 'string' ? obj.query : null;
  const rawParams = isSql ? obj?.params : null;

  const paramEntries: { label: string; value: unknown }[] = Array.isArray(
    rawParams
  )
    ? rawParams.map((v, i) => ({ label: `$${i + 1}`, value: v }))
    : rawParams != null &&
        typeof rawParams === 'object' &&
        !isRedacted(rawParams)
      ? Object.entries(rawParams as Record<string, unknown>).map(([k, v]) => ({
          label: `$${k}`,
          value: v
        }))
      : [];

  const footer =
    paramEntries.length > 0 ? (
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {paramEntries.map(({ label, value }) => (
          <span key={label} className="font-mono text-xs text-text-secondary">
            <span className="text-text-muted">{label}</span>
            {' = '}
            {isRedacted(value) ? (
              <span className="text-text-muted">******</span>
            ) : (
              JSON.stringify(value)
            )}
          </span>
        ))}
      </div>
    ) : undefined;

  return (
    <CodeBlock
      code={sqlQuery !== null ? sqlQuery : jsonWithRedacted(input)}
      language={sqlQuery !== null ? 'sql' : 'json'}
      label={showLabel ? 'query' : undefined}
      tone="info"
      footer={footer}
    />
  );
}

export function DbResult({
  output,
  showLabel
}: {
  output: Record<string, unknown> | unknown[];
  showLabel: boolean;
}) {
  const entries = Array.isArray(output) ? null : Object.entries(output);
  if (!entries || entries.length === 0) {
    return null;
  }

  const isComplex = entries.some(
    ([, v]) => v !== null && typeof v === 'object' && !isRedacted(v)
  );

  if (isComplex) {
    return (
      <CodeBlock
        code={jsonWithRedacted(output)}
        language="json"
        label={showLabel ? 'result' : undefined}
        tone="success"
      />
    );
  }

  const stats = (
    <div className="flex flex-wrap gap-x-6 gap-y-1">
      {entries.map(([k, v]) => (
        <span key={k} className="text-xs">
          <span className="text-text-muted">{k}:</span>{' '}
          {isRedacted(v) ? (
            <span className="font-mono text-text-muted">******</span>
          ) : (
            <span className="font-medium text-text-primary">{String(v)}</span>
          )}
        </span>
      ))}
    </div>
  );

  if (!showLabel) {
    return stats;
  }
  return (
    <Panel label="result" tone="success">
      {stats}
    </Panel>
  );
}
