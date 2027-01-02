import z, { ZodError } from 'zod';
import type { NextFunction, Request, Response } from 'express';

import buildSuccessResponse from '@/utils/buildSuccessResponse';
import { traceName } from '@/utils/zod';
import { buildIngestResult } from '@/services/ingest';
import type { IngestContext } from '@/services/ingest';
import { ingestIds } from '@/services/ingestIds';
import { enqueueIngestMessage } from '@/services/ingestQueue';
import { teamUsagePeriod } from '@/services/usagePeriod';
import logger from '@/services/logger';
import { calculations } from './calculationSchema';

const jsonObject = z.union([
  z.record(z.string(), z.unknown()),
  z.array(z.unknown())
]);

// Bare values are wrapped as { value } so readers always get an object.
const jsonSpanData = z
  .union([jsonObject, z.string(), z.number(), z.boolean(), z.null()], {
    error: 'Expected an object, a list, text, a number or a boolean'
  })
  .transform((value) =>
    value === null ? undefined : typeof value === 'object' ? value : { value }
  );

const httpMethod = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

const httpContentType = z.enum(['json', 'form', 'text']).nullable();

const httpBody = z.union([jsonObject, z.string().max(65_536)]).nullable();

const redactedMarker = z.object({ __redacted: z.literal(true) });

const httpHeaders = z
  .record(z.string().max(256), z.union([z.string().max(1024), redactedMarker]))
  .superRefine((h, ctx) => {
    if (Object.keys(h).length > 50) {
      ctx.addIssue({
        code: 'custom',
        message: 'headers cannot have more than 50 entries'
      });
    }
  });

const httpRequestInput = z.object({
  method: httpMethod,
  url: z.url().max(2048),
  headers: httpHeaders.optional(),
  content_type: httpContentType.optional(),
  body: httpBody.optional()
});

const httpResponseOutput = z.object({
  status: z.number().int().min(100).max(599),
  headers: httpHeaders.optional(),
  content_type: httpContentType.optional(),
  body: httpBody.optional()
});

const spanAlertCheck = z.object({
  target: z.string().max(256).optional(),
  value: z.number()
});

const spanAlert = z.object({
  // Identifies the issue in place of the label, which can then vary.
  key: z.string().min(1).max(128).optional(),
  label: z.string().max(128).optional(),
  level: z.enum(['warn', 'error']),
  checks: z.array(spanAlertCheck).min(1).max(200).optional()
});

const baseSpan = z.object({
  name: traceName,
  description: z.string().max(1000).optional(),
  alerts: z.array(spanAlert).max(100).optional(),
  durationMs: z.number().int().nonnegative().max(86_400_000).optional(),
  order: z.number().int().nonnegative(),
  parentOrder: z.number().int().nonnegative().optional(),
  // Wins over the pre-1.0 `public` flag. Both are stored as public.
  visibility: z.enum(['internal', 'portal']).optional(),
  public: z.boolean().default(false)
});

const dbSpanMetadata = z
  .object({
    collection: z.string().max(256).optional(),
    table: z.string().max(256).optional(),
    queryType: z.enum(['sql', 'nosql']).optional()
  })
  .optional();

const dbParamValue = z.union([
  z.string().max(1024),
  z.number(),
  z.boolean(),
  z.null(),
  redactedMarker
]);

const dbSpanInput = z
  .object({
    query: z.string().max(10_000).optional(),
    params: z.array(dbParamValue).max(100).optional()
  })
  .loose();

const dbSpanOutput = z.record(z.string().max(256), z.unknown());

const tableHighlight = z.enum(['danger', 'warn', 'success', 'info', 'muted']);

const cellFormat = {
  format: z.enum(['money', 'number', 'percent', 'integer', 'text']).optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/, {
      message: 'currency is an ISO 4217 code, such as AUD'
    })
    .optional(),
  unit: z.string().min(1).max(32).optional(),
  places: z.number().int().min(0).max(6).optional()
};

const tableColumn = z.union([
  z.string().max(256),
  z.object({
    label: z.string().max(256),
    span: z.number().int().positive().optional(),
    highlight: tableHighlight.optional(),
    ...cellFormat,
    // Colours a numeric cell by its sign, e.g. savings green and costs red.
    signHighlight: z
      .object({
        positive: tableHighlight.optional(),
        negative: tableHighlight.optional(),
        zero: tableHighlight.optional()
      })
      .optional()
  })
]);

// For key/value tables where each row has a different unit.
const typedCell = z.object({
  __cell: z.literal(true),
  value: z.union([
    z.number(),
    z.string().max(65_536),
    z.boolean(),
    z.null(),
    redactedMarker
  ]),
  span: z.number().int().positive().optional(),
  ...cellFormat
});

function isSpanningCell(cell: unknown): cell is { span?: number } {
  return (
    typeof cell === 'object' &&
    cell !== null &&
    ('__cellSpan' in cell || '__cell' in cell)
  );
}

function colTotalSpan(columns: unknown[]): number {
  return columns.reduce((sum: number, col: unknown) => {
    if (typeof col === 'object' && col !== null && 'span' in col) {
      return sum + ((col as { span?: number }).span ?? 1);
    }
    return sum + 1;
  }, 0);
}

function rowVisualSpan(row: unknown[]): number {
  return row.reduce((sum: number, cell: unknown) => {
    if (isSpanningCell(cell)) {
      return sum + (cell.span ?? 1);
    }
    return sum + 1;
  }, 0);
}

const tableSummaryStat = z.object({
  text: z.string().max(512),
  highlight: tableHighlight.optional()
});

const tableSection = z.object({
  title: z.string().max(256).optional(),
  rows: z.array(z.array(z.unknown()).max(50)).max(500),
  rowHighlights: z.array(tableHighlight.nullable()).max(500).optional(),
  cellHighlights: z
    .array(z.array(tableHighlight.nullable()).max(50))
    .max(500)
    .optional(),
  summary: z.array(tableSummaryStat).max(20).optional()
});

function validateRows(
  rows: unknown[][],
  columns: unknown[],
  ctx: z.RefinementCtx,
  path?: (string | number)[]
) {
  const total = colTotalSpan(columns);
  rows.forEach((row, r) => {
    row.forEach((cell, c) => {
      if (typeof cell === 'object' && cell !== null && '__cell' in cell) {
        const parsed = typedCell.safeParse(cell);
        if (!parsed.success) {
          ctx.addIssue({
            code: 'custom',
            message: `Invalid typed cell: ${parsed.error.issues[0]?.message ?? 'bad shape'}`,
            path: [...(path ?? []), r, c]
          });
        }
      }
    });
  });
  const valid = rows.every((row) => {
    const hasSpanCell = row.some((c) => isSpanningCell(c));
    return hasSpanCell
      ? rowVisualSpan(row) === total
      : row.length === columns.length;
  });
  if (!valid) {
    ctx.addIssue({
      code: 'custom',
      message:
        'Each row must have the same number of columns as defined in columns',
      ...(path !== undefined && { path })
    });
  }
}

const tableData = z
  .object({
    title: z.string().max(256).optional(),
    columns: z.array(tableColumn).max(50).optional(),
    rows: z.array(z.array(z.unknown()).max(50)).max(500).optional(),
    rowHighlights: z.array(tableHighlight.nullable()).max(500).optional(),
    cellHighlights: z
      .array(z.array(tableHighlight.nullable()).max(50))
      .max(500)
      .optional(),
    summary: z.array(tableSummaryStat).max(20).optional(),
    sections: z.array(tableSection).min(1).max(20).optional(),
    // Instead of rows or sections; rows are derived from these on read.
    calculations: calculations.optional()
  })
  .superRefine((data, ctx) => {
    if (data.calculations) {
      const drawn = [
        'columns',
        'rows',
        'sections',
        'rowHighlights',
        'cellHighlights',
        'summary'
      ].filter((k) => data[k as keyof typeof data] !== undefined);
      if (drawn.length > 0) {
        ctx.addIssue({
          code: 'custom',
          message: `A table with calculations draws its own rows, so it can't also have ${drawn.join(', ')}`
        });
      }
      return;
    }
    if (!data.columns) {
      ctx.addIssue({
        code: 'custom',
        message: 'tableData requires columns',
        path: ['columns']
      });
      return;
    }
    if (!data.rows && !data.sections) {
      ctx.addIssue({
        code: 'custom',
        message: 'tableData requires either rows or sections'
      });
      return;
    }
    if (data.rows && data.sections) {
      ctx.addIssue({
        code: 'custom',
        message: 'tableData cannot have both rows and sections'
      });
      return;
    }
    if (
      data.sections &&
      (data.rowHighlights !== undefined || data.cellHighlights !== undefined)
    ) {
      ctx.addIssue({
        code: 'custom',
        message:
          'rowHighlights and cellHighlights cannot be used with sections; add them to each section instead'
      });
      return;
    }
    if (data.rows) {
      validateRows(data.rows, data.columns, ctx, ['rows']);
    } else {
      for (const [i, section] of (data.sections ?? []).entries()) {
        validateRows(section.rows, data.columns, ctx, ['sections', i, 'rows']);
      }
    }
  });

const chartType = z.enum(['line', 'bar', 'pie', 'scatter']);

const chartSeries = z.object({
  name: z.string().max(256).optional(),
  // SDKs send NaN as null: a gap in the chart.
  data: z.array(z.number().nullable()).max(1000)
});

const chartReferenceLine = z.object({
  // SDKs send NaN as null; such a line is omitted.
  value: z.number().nullable(),
  label: z.string().max(256).optional()
});

const chartData = z.object({
  title: z.string().max(256).optional(),
  type: chartType,
  labels: z.array(z.string().max(256)).max(1000),
  series: z.array(chartSeries).max(20),
  referenceLines: z
    .array(chartReferenceLine)
    .max(20)
    .transform((lines) =>
      lines.filter(
        (line): line is { value: number; label?: string } => line.value !== null
      )
    )
    .optional()
});

// For provider-shaped messages (pre-1.0 SDKs or direct callers). Matches the
// SDKs' format: `[tool call: lookup({"id":1})]`.
function toolCallText(name: string, args: unknown): string {
  const none =
    args === undefined ||
    args === null ||
    args === '' ||
    args === '{}' ||
    (typeof args === 'object' &&
      !Array.isArray(args) &&
      Object.keys(args).length === 0);
  if (none) {
    return `[tool call: ${name}()]`;
  }
  return `[tool call: ${name}(${typeof args === 'string' ? args : JSON.stringify(args)})]`;
}

function partText(part: unknown): string {
  if (typeof part === 'string') {
    return part;
  }
  if (typeof part !== 'object' || part === null) {
    return String(part);
  }
  const p = part as Record<string, unknown>;
  const type = typeof p.type === 'string' ? p.type : undefined;
  if (typeof p.text === 'string' && (!type || type.endsWith('text'))) {
    return p.text;
  }
  if (type?.endsWith('tool_use') && typeof p.name === 'string') {
    return toolCallText(p.name, p.input);
  }
  if (type === 'tool_result') {
    const result = contentText(p.content);
    return result ? `[tool result] ${result}` : '[tool result]';
  }
  return `[${type ?? 'content'}]`;
}

function contentText(content: unknown): string {
  if (content === null || content === undefined) {
    return '';
  }
  if (Array.isArray(content)) {
    return content
      .map(partText)
      .filter((t) => t !== '')
      .join('\n');
  }
  return partText(content);
}

const llmText = z
  .union([z.string(), z.array(z.unknown()), z.null()], {
    error: 'Expected text or a list of content blocks'
  })
  .transform(contentText)
  .pipe(z.string().max(65_536));

function isRedactedMarker(value: unknown): value is { __redacted: true } {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { __redacted?: unknown }).__redacted === true
  );
}

// `schema`, or the redacted marker. Not a z.union, which would collapse the
// schema's issues into a single "Invalid input".
function orRedacted<T extends z.ZodType>(schema: T) {
  return z.unknown().transform((value, ctx) => {
    if (isRedactedMarker(value)) {
      return value;
    }
    const parsed = schema.safeParse(value);
    if (parsed.success) {
      return parsed.data as z.output<T>;
    }
    for (const issue of parsed.error.issues) {
      ctx.addIssue({
        code: 'custom',
        message: issue.message,
        path: issue.path
      });
    }
    return z.NEVER;
  });
}

const llmToolCalls = z
  .array(
    z
      .object({
        function: z
          .object({ name: z.string(), arguments: z.unknown().optional() })
          .optional()
      })
      .loose()
  )
  .optional();

const llmMessage = z
  .object({
    role: z.string().min(1).max(64),
    content: orRedacted(llmText).optional(),
    tool_calls: llmToolCalls
  })
  .transform(({ role, content, tool_calls }) => {
    if (isRedactedMarker(content)) {
      return { role, content };
    }
    const calls = (tool_calls ?? []).flatMap((c) =>
      c.function ? [toolCallText(c.function.name, c.function.arguments)] : []
    );
    return {
      role,
      content: [content ?? '', ...calls].filter((t) => t !== '').join('\n')
    };
  });

const llmSpanInput = z.object({
  prompt: orRedacted(z.string().max(65_536)).optional(),
  messages: orRedacted(z.array(llmMessage).max(200)).optional(),
  system: orRedacted(llmText).optional(),
  provider: z.string().max(128).optional(),
  model: z.string().max(128).optional()
});

const llmSpanOutput = z.object({
  // Null when the reply is only tool calls.
  response: z
    .union([z.string().max(65_536), jsonObject, z.null()])
    .transform((r) => r ?? undefined)
    .optional(),
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  stopReason: z.string().max(64).optional()
});

const imageSpanData = z.object({
  url: z.url().max(2048),
  label: z.string().max(256).optional()
});

const spanSchema = z.discriminatedUnion('type', [
  baseSpan.extend({
    type: z.literal('http'),
    input: httpRequestInput.optional(),
    output: httpResponseOutput.optional()
  }),
  baseSpan.extend({
    type: z.literal('table'),
    input: tableData.optional(),
    output: tableData.optional()
  }),
  baseSpan.extend({
    type: z.literal('chart'),
    input: chartData.optional(),
    output: chartData.optional()
  }),
  baseSpan.extend({
    type: z.literal('llm'),
    input: llmSpanInput.optional(),
    output: llmSpanOutput.optional()
  }),
  baseSpan.extend({
    type: z.literal('image'),
    input: imageSpanData.optional(),
    output: imageSpanData.optional()
  }),
  baseSpan.extend({
    type: z.literal('db'),
    input: dbSpanInput.optional(),
    output: dbSpanOutput.optional(),
    metadata: dbSpanMetadata
  }),
  baseSpan.extend({
    type: z.literal('message'),
    text: z.string().max(2048).optional(),
    level: z.enum(['info', 'warn', 'error']).default('info')
  }),
  baseSpan.extend({
    type: z.literal('json'),
    input: jsonSpanData.optional(),
    output: jsonSpanData.optional()
  }),
  // A group's visibility comes from its children.
  baseSpan.omit({ visibility: true, public: true }).extend({
    type: z.literal('group')
  })
]);

const retentionPeriod = z.enum(['1d', '7d', '30d', '90d', '1y']);

export const ingestSchema = z.object({
  name: traceName,
  environment: z.string().max(256).optional(),
  metadata: z
    .record(
      z.string().max(64),
      z.union([z.string().max(256), z.number(), z.boolean(), z.null()])
    )
    .refine((obj) => Object.keys(obj).length <= 10, {
      message: 'metadata cannot have more than 10 keys'
    })
    .optional(),
  durationMs: z.number().int().nonnegative().max(86_400_000).optional(),
  retentionPeriod: retentionPeriod.default('30d'),
  spans: z
    .array(spanSchema)
    .min(1)
    .superRefine((arr, ctx) => {
      const orders = new Set<number>();
      for (const [i, s] of arr.entries()) {
        if (orders.has(s.order)) {
          ctx.addIssue({
            code: 'custom',
            message: 'span order values must be unique',
            path: [i]
          });
        }
        orders.add(s.order);
      }
      for (const [i, s] of arr.entries()) {
        if (s.type === 'group') {
          if (!arr.some((c) => c.parentOrder === s.order)) {
            ctx.addIssue({
              code: 'custom',
              message: 'group span has no children',
              path: [i]
            });
          }
          continue;
        }
        if (s.type === 'message') {
          continue;
        }
        if (s.input === undefined && s.output === undefined) {
          ctx.addIssue({
            code: 'custom',
            message: 'span has no content (requires input or output)',
            path: [i]
          });
        }
      }
    })
    .refine((arr) => arr.filter((s) => s.type !== 'group').length <= 500, {
      message: 'spans cannot have more than 500 non-group spans'
    })
});

type TableDataParsed = z.infer<typeof tableData>;

function normaliseTableData(
  data: TableDataParsed | undefined
): TableDataParsed | undefined {
  if (!data || data.sections !== undefined || data.calculations !== undefined) {
    return data;
  }
  const { rows, rowHighlights, cellHighlights, summary, ...rest } = data;
  return {
    ...rest,
    sections: [{ rows: rows!, rowHighlights, cellHighlights, summary }]
  };
}

// Omit over each member of a union, so a span keeps its own type.
type WithoutVisibility<S> = S extends unknown ? Omit<S, 'visibility'> : never;

// Normalises visibility to the stored public flag, so everything downstream
// only sees public. Groups have neither.
function withPublic<
  S extends { type: string; visibility?: 'internal' | 'portal' }
>(span: S): WithoutVisibility<S> {
  const { visibility, ...rest } = span;
  return (
    visibility === undefined
      ? rest
      : { ...rest, public: visibility === 'portal' }
  ) as WithoutVisibility<S>;
}

// Throws ZodError on invalid input.
export function parseIngestBody(raw: unknown) {
  const parsed = ingestSchema.parse(raw);
  const spans = parsed.spans.map((span) => {
    const s = withPublic(span);
    if (s.type === 'message') {
      const { text, level, ...rest } = s;
      return {
        ...rest,
        output: { ...(text !== undefined && { text }), level }
      };
    }
    if (s.type === 'table') {
      return {
        ...s,
        input: normaliseTableData(s.input),
        output: normaliseTableData(s.output)
      };
    }
    return s;
  });
  return { ...parsed, spans };
}

export async function ingestController(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const body = parseIngestBody(req.body);
    const ctx: IngestContext = {
      projectId: req.recountProject!.id,
      sandbox: req.recountSandbox ?? false,
      teamId: req.recountTeam?.id,
      maxRetentionDays: req.recountEntitlements?.maxRetentionDays,
      usagePeriod: req.recountEntitlements
        ? teamUsagePeriod(req.recountEntitlements)
        : undefined
    };
    const ids = ingestIds({
      projectId: ctx.projectId,
      sandbox: ctx.sandbox,
      idempotencyKey: req.get('Idempotency-Key'),
      spanCount: body.spans.length
    });
    const dateCreated = new Date();

    await enqueueIngestMessage({
      kind: 'trace',
      dateCreated,
      ...ids,
      body,
      ctx
    });
    res
      .status(201)
      .json(
        buildSuccessResponse(buildIngestResult(body, ctx, ids, dateCreated))
      );
  } catch (err) {
    if (err instanceof ZodError && req.recountProject?.id) {
      const errors = err.issues.map((issue) => ({
        path:
          issue.path.reduce<string>(
            (acc, seg, i) =>
              typeof seg === 'number'
                ? `${acc}[${seg}]`
                : i === 0
                  ? String(seg)
                  : `${acc}.${String(seg)}`,
            ''
          ) || '(root)',
        message: issue.message
      }));
      const dateExpires = new Date();
      dateExpires.setDate(dateExpires.getDate() + 7);
      enqueueIngestMessage({
        kind: 'failure',
        projectId: req.recountProject.id,
        traceName: typeof req.body?.name === 'string' ? req.body.name : null,
        errors,
        sandbox: req.recountSandbox ?? false,
        dateExpires
      }).catch((e: unknown) => {
        logger.warn('Failed to enqueue ingest failure', { err: e });
      });
    }
    next(err);
  }
}

export default ingestController;
