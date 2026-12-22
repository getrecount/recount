import { type ReactNode, createElement, Fragment } from 'react';
import { formatDistanceToNowStrict, format, isFuture } from 'date-fns';

// "3 hours ago", or past a day "10 Nov 2026" (10/11 is ambiguous by locale).
export function formatRelativeTime(date: string | Date): string {
  const d = new Date(date);
  if (Date.now() - d.getTime() > 24 * 60 * 60 * 1000) {
    return format(d, 'd MMM yyyy');
  }
  return formatDistanceToNowStrict(d, { addSuffix: true });
}

export function formatExpiry(date: string | Date): string {
  const d = new Date(date);
  if (!isFuture(d)) {
    return 'Expired';
  }
  return `Expires ${formatDistanceToNowStrict(d, { addSuffix: true })}`;
}

export function isExpiringSoon(date: string | Date): boolean {
  return new Date(date).getTime() - Date.now() < 24 * 60 * 60 * 1000;
}

const URL_RE = /https?:\/\/[^\s,|)<>'"]+/g;

export function linkifyText(text: string, linkClass?: string): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  URL_RE.lastIndex = 0;
  while ((match = URL_RE.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(text.slice(last, match.index));
    }
    parts.push(
      createElement(
        'a',
        {
          key: match.index,
          href: match[0],
          target: '_blank',
          rel: 'noopener noreferrer',
          className: linkClass ?? 'text-accent underline hover:opacity-80'
        },
        match[0]
      )
    );
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    parts.push(text.slice(last));
  }
  return parts.length === 1 && typeof parts[0] === 'string'
    ? parts[0]
    : createElement(Fragment, null, ...parts);
}

export function isRedacted(v: unknown): boolean {
  return (
    typeof v === 'object' &&
    v !== null &&
    (v as Record<string, unknown>).__redacted === true
  );
}

export function jsonWithRedacted(data: unknown): string {
  return JSON.stringify(
    data,
    (_key, value) => (isRedacted(value) ? '******' : value),
    2
  );
}

export function formatCurrency(amountCents: number, currency: string): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency
  }).format(amountCents / 100);
}

export function formatDuration(ms: number | null): string {
  if (ms === null) {
    return '-';
  }
  if (ms < 1000) {
    return `${ms}ms`;
  }
  return `${(ms / 1000).toFixed(2)}s`;
}

// "a", "a and b", "a, b and c".
export function joinList(items: string[]): string {
  return items.length <= 1
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
