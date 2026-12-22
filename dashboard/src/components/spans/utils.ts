import type { Span, SpanType } from '@/types/trace';
import { isRedacted, jsonWithRedacted } from '@/utils/format';

export const spanTypeBadgeStyles: Record<SpanType, string> = {
  http: 'bg-info-muted text-info',
  json: 'bg-success-muted text-success',
  table: 'bg-warning-muted text-warning',
  chart: 'bg-danger-muted text-danger',
  message: 'bg-bg-overlay text-text-secondary',
  llm: 'bg-accent-muted text-accent',
  image: 'bg-warning-muted text-warning',
  db: 'bg-success-muted text-success',
  group: 'bg-bg-overlay text-text-secondary'
};

export function dbTarget(span: Span): string | null {
  if (span.type !== 'db' || !span.metadata) {
    return null;
  }
  return span.metadata.collection ?? span.metadata.table ?? null;
}

export function httpSpanMeta(span: Span) {
  const input =
    span.input && typeof span.input === 'object' && !Array.isArray(span.input)
      ? (span.input as Record<string, unknown>)
      : null;
  const output =
    span.output &&
    typeof span.output === 'object' &&
    !Array.isArray(span.output)
      ? (span.output as Record<string, unknown>)
      : null;
  return {
    method: typeof input?.method === 'string' ? input.method : '',
    url: typeof input?.url === 'string' ? input.url : '',
    status: typeof output?.status === 'number' ? output.status : null
  };
}

export function llmSpanMeta(span: Span) {
  const input =
    span.input && typeof span.input === 'object' && !Array.isArray(span.input)
      ? (span.input as Record<string, unknown>)
      : null;
  return {
    provider: typeof input?.provider === 'string' ? input.provider : null,
    model: typeof input?.model === 'string' ? input.model : null
  };
}

export function imageSpanLabel(span: Span): string | null {
  for (const data of [span.input, span.output]) {
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const label = (data as Record<string, unknown>).label;
      if (typeof label === 'string') {
        return label;
      }
    }
  }
  return null;
}

export function httpStatusColor(status: number): string {
  if (status >= 500) {
    return 'text-danger';
  }
  if (status >= 400) {
    return 'text-warning';
  }
  return 'text-success';
}

export function httpStatusChip(status: number): string {
  if (status >= 500) {
    return 'bg-danger-muted text-danger';
  }
  if (status >= 400) {
    return 'bg-warning-muted text-warning';
  }
  return 'bg-success-muted text-success';
}

export function httpMethodChip(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'bg-info-muted text-info';
    case 'POST':
      return 'bg-success-muted text-success';
    case 'PUT':
    case 'PATCH':
      return 'bg-warning-muted text-warning';
    case 'DELETE':
      return 'bg-danger-muted text-danger';
    default:
      return 'bg-bg-overlay text-text-secondary';
  }
}

export function buildCurlCommand(span: Span): string {
  const input = span.input as Record<string, unknown>;
  const method = (input.method as string) || 'GET';
  const url = (input.url as string) || '';
  const headers = (input.headers as Record<string, unknown>) || {};
  const contentType = input.content_type as string | null;
  const body = input.body;

  const parts: string[] = [`curl -X ${method}`];

  for (const [key, value] of Object.entries(headers)) {
    const safeValue = isRedacted(value) ? 'REDACTED' : String(value ?? '');
    parts.push(`  -H '${key}: ${safeValue}'`);
  }

  if (body != null) {
    if (contentType === 'form' && typeof body === 'object') {
      for (const [k, v] of Object.entries(body as Record<string, string>)) {
        parts.push(`  --data-urlencode '${k}=${v}'`);
      }
    } else if (contentType === 'text') {
      parts.push(`  --data '${String(body)}'`);
    } else {
      parts.push(`  --data '${jsonWithRedacted(body)}'`);
    }
  }

  parts.push(`  '${url}'`);

  return parts.join(' \\\n');
}

function toVarName(key: string): string {
  return (
    key
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '') || 'value'
  );
}

function jsonWithVariables(data: unknown, vars: Set<string>): string {
  return JSON.stringify(
    data,
    (key, value) => {
      if (isRedacted(value)) {
        const varName = toVarName(key);
        vars.add(varName);
        return `{{${varName}}}`;
      }
      return value;
    },
    2
  );
}

function buildPostmanItem(
  span: Span,
  vars: Set<string>
): Record<string, unknown> {
  const input = span.input as Record<string, unknown>;
  const method = ((input.method as string) || 'GET').toUpperCase();
  const rawUrl = (input.url as string) || '';
  const headers = (input.headers as Record<string, unknown>) || {};
  const contentType = input.content_type as string | null;
  const body = input.body;

  const headerItems = Object.entries(headers).map(([key, value]) => {
    if (isRedacted(value)) {
      const varName = toVarName(key);
      vars.add(varName);
      return { key, value: `{{${varName}}}`, type: 'text' };
    }
    return { key, value: String(value ?? ''), type: 'text' };
  });

  let urlObj: Record<string, unknown> = { raw: rawUrl };
  try {
    const u = new URL(rawUrl);
    urlObj = {
      raw: rawUrl,
      protocol: u.protocol.replace(':', ''),
      host: u.hostname.split('.'),
      path: u.pathname.split('/').filter(Boolean),
      query: [...u.searchParams.entries()].map(([key, value]) => ({
        key,
        value
      }))
    };
  } catch {
    // keep raw only
  }

  let bodyObj: Record<string, unknown> | undefined;
  if (body != null) {
    if (contentType === 'form' && typeof body === 'object') {
      bodyObj = {
        mode: 'urlencoded',
        urlencoded: Object.entries(body as Record<string, string>).map(
          ([key, value]) => ({ key, value, type: 'text' })
        )
      };
    } else if (contentType === 'text') {
      bodyObj = { mode: 'raw', raw: String(body) };
    } else {
      bodyObj = {
        mode: 'raw',
        raw: jsonWithVariables(body, vars),
        options: { raw: { language: 'json' } }
      };
    }
  }

  return {
    name: span.name,
    request: {
      method,
      header: headerItems,
      ...(bodyObj ? { body: bodyObj } : {}),
      url: urlObj
    },
    response: []
  };
}

export function buildPostmanCollection(spans: Span[], name: string): object {
  const vars = new Set<string>();
  const items = spans.map((s) => buildPostmanItem(s, vars));
  return {
    info: {
      name,
      schema:
        'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'
    },
    ...(vars.size > 0
      ? {
          variable: [...vars].map((key) => ({
            key,
            value: '',
            type: 'string'
          }))
        }
      : {}),
    item: items
  };
}

// Groups often have no duration of their own; fall back to the sum of their
// children's (spans have no start time, so this assumes they ran in sequence).
export function groupDuration(
  span: Span,
  children: Span[],
  childrenMap?: Map<number, Span[]>
): number | null {
  if (span.durationMs !== null) {
    return span.durationMs;
  }
  const timed = children
    .map((c) =>
      c.type === 'group' && childrenMap
        ? groupDuration(c, childrenMap.get(c.order) ?? [], childrenMap)
        : c.durationMs
    )
    .filter((d): d is number => d !== null);
  if (timed.length === 0) {
    return null;
  }
  return timed.reduce((sum, d) => sum + d, 0);
}
