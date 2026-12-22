import { useState } from 'react';

import Panel from '@/components/Panel';

export function ImageSpanView({
  data,
  showLabel = false,
  labelType
}: {
  data: unknown;
  showLabel?: boolean;
  labelType: 'input' | 'output';
}) {
  const [failed, setFailed] = useState(false);
  const d =
    data && typeof data === 'object' && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : null;
  const url = typeof d?.url === 'string' ? d.url : null;
  const label = typeof d?.label === 'string' ? d.label : null;

  if (!url) {
    return null;
  }

  const content = (
    <>
      {label && <p className="mb-2 text-xs text-text-muted">{label}</p>}
      {failed ? (
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="font-mono text-xs text-info underline"
        >
          {url}
        </a>
      ) : (
        <img
          src={url}
          alt={label ?? ''}
          className="max-w-full rounded"
          onError={() => setFailed(true)}
        />
      )}
    </>
  );

  if (!showLabel) {
    return <div>{content}</div>;
  }
  return (
    <Panel
      label={labelType === 'input' ? 'in' : 'out'}
      tone={labelType === 'output' ? 'success' : 'info'}
    >
      {content}
    </Panel>
  );
}
