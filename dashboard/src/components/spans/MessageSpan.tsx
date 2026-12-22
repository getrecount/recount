import { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Clock,
  Flag,
  Info,
  Link2
} from 'lucide-react';

import { formatDuration, linkifyText } from '@/utils/format';
import type { MessageSpanOutput, Span } from '@/types/trace';

const LEVEL_STYLES = {
  info: { bg: 'bg-info-muted', text: 'text-info', dot: 'border-info bg-info' },
  warn: {
    bg: 'bg-warning-muted',
    text: 'text-warning',
    dot: 'border-warning bg-warning'
  },
  error: {
    bg: 'bg-danger-muted',
    text: 'text-danger',
    dot: 'border-danger bg-danger'
  }
} as const;

const LEVEL_ICON = {
  info: Info,
  warn: AlertTriangle,
  error: AlertCircle
} as const;

export function MessageSpan({
  span,
  isLast,
  showFlag = false
}: {
  span: Span & { type: 'message' };
  isLast: boolean;
  showFlag?: boolean;
}) {
  const [highlighted, setHighlighted] = useState(
    () => window.location.hash === `#span-${span.id}`
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!highlighted) {
      return;
    }
    const t = setTimeout(() => setHighlighted(false), 1500);
    return () => clearTimeout(t);
  }, [highlighted]);

  const copyLink = (e: React.MouseEvent) => {
    e.stopPropagation();
    const url = `${window.location.origin}${window.location.pathname}#span-${span.id}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const out = span.output as MessageSpanOutput | null;
  const level = out?.level ?? 'info';
  const text = out?.text;
  const styles = LEVEL_STYLES[level];
  const LevelIcon = LEVEL_ICON[level];

  return (
    <div className="group flex gap-4">
      <div className="flex w-8 flex-col items-center pt-3.5">
        {showFlag ? (
          <div className="shrink-0 rounded-full bg-success p-1.5">
            <Flag size={11} className="fill-text-inverse text-text-inverse" />
          </div>
        ) : (
          <div
            className={`h-2.5 w-2.5 shrink-0 rounded-full border-2 ${styles.dot}`}
          />
        )}
        {!isLast && (
          <div className="mt-1.5 w-0 flex-1 border-l border-border/50" />
        )}
      </div>
      <div className={`min-w-0 flex-1 ${!isLast ? 'pb-4' : ''}`}>
        <div
          className={`flex items-start gap-2 rounded px-3 py-2 ring-2 transition-all duration-700 ${styles.bg} ${highlighted ? 'ring-accent/40' : 'ring-transparent'}`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <LevelIcon size={14} className={`shrink-0 ${styles.text}`} />
              <span className="text-sm font-medium text-text-primary">
                {span.name}
              </span>
              {span.durationMs !== null && (
                <span className="ml-auto flex items-center gap-1 text-xs tabular-nums text-text-muted">
                  <Clock size={11} />
                  {formatDuration(span.durationMs)}
                </span>
              )}
            </div>
            {text && (
              <p
                className={`mt-0.5 text-xs ${styles.text} opacity-90 pl-[22px]`}
              >
                {linkifyText(text, `underline hover:opacity-80 ${styles.text}`)}
              </p>
            )}
          </div>
          <button
            onClick={copyLink}
            className="shrink-0 self-start rounded p-0.5 text-text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:text-text-primary"
            title="Copy link to span"
          >
            {copied ? <Check size={12} /> : <Link2 size={12} />}
          </button>
        </div>
      </div>
    </div>
  );
}
