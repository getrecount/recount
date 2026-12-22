import { type ReactNode, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Flag,
  Info,
  Link2,
  Terminal
} from 'lucide-react';

import { ActionButton } from '@/components/ActionButton';
import { PanelHeader, PanelIconBadge } from '@/components/PanelHeader';
import DataTable from '@/components/DataTable';
import { Tooltip } from '@/components/Tooltip';
import { linkifyText } from '@/utils/format';
import { PortalUserBadge } from './PortalUserBadge';
import IOBlock from './IOBlock';
import { HttpRequest, HttpResponse } from './HttpSpan';
import { DbQuery, DbResult } from './DbSpan';
import { LlmInput, LlmOutput } from './LlmSpan';
import { ImageSpanView } from './ImageSpan';
import { spanMetaRow } from './SpanMeta';
import { buildCurlCommand } from './utils';
import type { MessageSpanOutput, Span, SpanAlert } from '@/types/trace';

function alertBreachText(alert: SpanAlert): string {
  const checks = alert.checks ?? [];
  // The app already decided this alert fires: checks are context values,
  // not thresholds to evaluate.
  if (checks.length === 0) {
    return alert.label ?? '';
  }
  const prefix = alert.label ? `${alert.label}: ` : '';
  const parts = checks.map((c) =>
    c.value === undefined
      ? (c.target ?? '')
      : c.target
        ? `${c.target}: ${c.value}`
        : String(c.value)
  );
  return `${prefix}${parts.join(', ')}`;
}

const MESSAGE_LEVEL_STYLES = {
  info: { bg: 'bg-info-muted', text: 'text-info' },
  warn: { bg: 'bg-warning-muted', text: 'text-warning' },
  error: { bg: 'bg-danger-muted', text: 'text-danger' }
} as const;

const MESSAGE_LEVEL_ICON = {
  info: Info,
  warn: AlertTriangle,
  error: AlertCircle
} as const;

export function SpanContent({
  span,
  portalUserBadge
}: {
  span: Span;
  portalUserBadge?: ReactNode;
}) {
  const hasContent = span.input !== null || span.output !== null;

  if (span.type === 'message') {
    const out = span.output as MessageSpanOutput | null;
    const level = out?.level ?? 'info';
    const styles = MESSAGE_LEVEL_STYLES[level];
    const LevelIcon = MESSAGE_LEVEL_ICON[level];
    return (
      <div
        className={`flex items-start gap-3 rounded-control px-4 py-3 ${styles.bg}`}
      >
        <LevelIcon size={15} className={`mt-0.5 shrink-0 ${styles.text}`} />
        <div>
          <p className={`text-sm font-medium ${styles.text}`}>{span.name}</p>
          {out?.text && (
            <p className={`mt-1 text-xs ${styles.text} opacity-90`}>
              {linkifyText(
                out.text,
                `underline hover:opacity-80 ${styles.text}`
              )}
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      {span.alerts
        ?.filter((a) => a.status !== 'ok')
        .map((a, i) => (
          <div
            key={i}
            className={`mb-3 flex items-center gap-2 rounded px-3 py-2 text-xs ${
              a.status === 'error'
                ? 'bg-danger-muted text-danger'
                : 'bg-warning-muted text-warning'
            }`}
          >
            <AlertTriangle size={12} className="shrink-0" />
            <span>
              <span className="font-medium capitalize">{a.status}:</span>{' '}
              {alertBreachText(a)}
            </span>
          </div>
        ))}

      {!hasContent && (
        <p className="text-sm text-text-muted">No input or output recorded.</p>
      )}

      {span.type === 'db' ? (
        <div className="space-y-4">
          {span.input !== null && (
            <DbQuery
              input={span.input}
              isSql={span.metadata?.queryType === 'sql'}
              showLabel={span.output !== null}
            />
          )}
          {span.output !== null && (
            <DbResult output={span.output} showLabel={span.input !== null} />
          )}
        </div>
      ) : span.type === 'llm' ? (
        <div className="space-y-7">
          {span.input !== null && (
            <LlmInput data={span.input} showLabel={span.output !== null} />
          )}
          {span.output !== null && (
            <LlmOutput data={span.output} showLabel={span.input !== null} />
          )}
        </div>
      ) : span.type === 'image' ? (
        <div className="space-y-7">
          {span.input !== null && (
            <ImageSpanView
              data={span.input}
              showLabel={span.output !== null}
              labelType="input"
            />
          )}
          {span.output !== null && (
            <ImageSpanView
              data={span.output}
              showLabel={span.input !== null}
              labelType="output"
            />
          )}
        </div>
      ) : (
        <div className="space-y-7">
          {span.input !== null &&
            (span.type === 'http' ? (
              <HttpRequest data={span.input} />
            ) : (
              <IOBlock type="input" showLabel={span.output !== null}>
                <DataTable data={span.input} extraActions={portalUserBadge} />
              </IOBlock>
            ))}
          {span.output !== null &&
            (span.type === 'http' ? (
              <HttpResponse data={span.output} />
            ) : (
              <IOBlock type="output" showLabel={span.input !== null}>
                <DataTable
                  data={span.output}
                  extraActions={
                    span.input === null ? portalUserBadge : undefined
                  }
                />
              </IOBlock>
            ))}
        </div>
      )}
    </>
  );
}

export default function SpanDetail({
  span,
  isLast = false,
  showPortalUserBadge = true,
  showLinkCopy = true,
  extraActions
}: {
  span: Span;
  isLast?: boolean;
  showPortalUserBadge?: boolean;
  showLinkCopy?: boolean;
  extraActions?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  const copy = () => {
    const url = `${window.location.origin}${window.location.pathname}#span-${span.id}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyCurl = () => {
    navigator.clipboard.writeText(buildCurlCommand(span));
    setCopiedCurl(true);
    setTimeout(() => setCopiedCurl(false), 2000);
  };

  const isPortalVisible =
    showPortalUserBadge &&
    span.type !== 'group' &&
    span.visibility === 'portal';
  const hasContent = span.input !== null || span.output !== null;
  const supportsInlinePortalUserBadge =
    hasContent &&
    (span.type === 'table' || span.type === 'json' || span.type === 'chart');
  const portalUserBadge = isPortalVisible ? <PortalUserBadge /> : undefined;

  return (
    <div>
      <PanelHeader
        icon={
          isLast ? (
            <PanelIconBadge bg="bg-success">
              <Flag size={9} className="text-bg-base" />
            </PanelIconBadge>
          ) : undefined
        }
        title={span.name}
        description={span.description ?? undefined}
        meta={spanMetaRow(span)}
        actions={
          <>
            {span.type === 'http' && (
              <ActionButton
                onClick={copyCurl}
                icon={copiedCurl ? <Check size={11} /> : <Terminal size={11} />}
                label={copiedCurl ? 'Copied!' : 'Copy cURL'}
              />
            )}
            {isPortalVisible && !supportsInlinePortalUserBadge && (
              <PortalUserBadge />
            )}
            {showLinkCopy && (
              <Tooltip label="Copy link to span" side="bottom">
                <button
                  onClick={copy}
                  className="flex items-center rounded-control p-1.5 text-text-muted transition-colors hover:bg-bg-elevated hover:text-text-primary"
                >
                  {copied ? <Check size={15} /> : <Link2 size={15} />}
                </button>
              </Tooltip>
            )}
            {extraActions}
          </>
        }
      />
      <div className="p-5">
        <SpanContent
          span={span}
          portalUserBadge={
            supportsInlinePortalUserBadge ? portalUserBadge : undefined
          }
        />
      </div>
    </div>
  );
}
