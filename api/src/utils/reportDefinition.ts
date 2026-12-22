import z from 'zod';
import type { TemplateDefinition } from 'reports';

import { viewSchema } from './recordDefinitions';

// Cross-field rules are checked by definitionProblems.

const MAX_BLOCKS = 20;
const MAX_RECORDS = 10;
const MAX_ROWS = 50;
const MAX_TEXT = 5000;

const filter = z.discriminatedUnion('field', [
  z.object({
    field: z.literal('name'),
    op: z.enum(['is', 'contains']),
    value: z.string().min(1).max(500)
  }),
  z.object({
    field: z.literal('environment'),
    op: z.literal('is'),
    value: z.string().min(1).max(100)
  })
]);
const filters = z.array(filter).max(10);

const aggregate = z.enum([
  'count',
  'error_count',
  'warn_count',
  'successful_count',
  'error_rate',
  'warn_rate',
  'success_rate',
  'p50_duration',
  'p95_duration',
  'avg_duration',
  'active_days',
  'last_seen',
  'active_workflows',
  'distinct_error_reasons',
  'new_error_reasons'
]);

const threshold = z.object({
  direction: z.enum(['above', 'below']),
  warn: z.number().finite().optional(),
  critical: z.number().finite().optional()
});

const series = z.object({
  aggregate,
  label: z.string().min(1).max(60).optional(),
  thresholds: threshold.optional()
});

const query = z.object({
  filters: filters.optional(),
  series: z.array(series).min(1).max(3),
  groupBy: z
    .union([
      z.enum(['name', 'environment']),
      z.object({ time: z.enum(['day', 'week', 'month']) })
    ])
    .optional(),
  sort: z
    .object({
      by: z.union([z.number().int().min(0).max(2), z.literal('group')]),
      dir: z.enum(['asc', 'desc'])
    })
    .optional(),
  limit: z.number().int().min(1).max(MAX_ROWS).optional(),
  compare: z.boolean().optional()
});

const id = z.string().min(1).max(40);
const title = z.string().min(1).max(120);

const block = z.discriminatedUnion('type', [
  z.object({
    id,
    type: z.literal('cover'),
    title,
    subtitle: z.string().max(200).optional()
  }),
  z.object({ id, type: z.literal('summary'), text: z.string().max(MAX_TEXT) }),
  z.object({ id, type: z.literal('needs_attention') }),
  z.object({
    id,
    type: z.literal('kpis'),
    title: title.optional(),
    tiles: z
      .array(
        z.object({
          series,
          filters: filters.optional(),
          compare: z.boolean().optional()
        })
      )
      .min(1)
      .max(6)
  }),
  z.object({
    id,
    type: z.literal('chart'),
    title,
    kind: z.enum(['line', 'bar']),
    query
  }),
  z.object({ id, type: z.literal('table'), title, query }),
  z.object({
    id,
    type: z.literal('exceptions'),
    title: title.optional(),
    status: z.enum(['error', 'warn']),
    filters: filters.optional(),
    limit: z.number().int().min(1).max(MAX_ROWS).optional(),
    appendix: z.boolean().optional()
  }),
  z.object({ id, type: z.literal('changes'), title: title.optional() }),
  z.object({
    id,
    type: z.literal('text'),
    markdown: z.string().max(MAX_TEXT)
  }),
  z.object({ id, type: z.literal('methodology'), title: title.optional() }),
  z.object({ id, type: z.literal('data_integrity'), title: title.optional() })
]);

// A CSV issued with each report.
const reportRecords = z
  .object({
    // Used as the storage filename.
    id: id.regex(
      /^[A-Za-z0-9_-]+$/,
      'Records IDs can only use letters, numbers, hyphens and underscores'
    ),
    title,
    view: viewSchema,
    totals: z.array(z.string().min(1).max(64)).max(6).optional()
  })
  .strict();

const date = z.iso.date();

const period = z.discriminatedUnion('kind', [
  z.object({
    kind: z.enum(['previous_week', 'previous_month', 'this_week', 'this_month'])
  }),
  z.object({
    kind: z.literal('last_n_days'),
    days: z.number().int().min(1).max(366)
  }),
  z
    .object({ kind: z.literal('custom'), start: date, end: date })
    .refine((p) => p.start <= p.end, 'The period must end after it starts')
]);

export const templateDefinitionSchema = z
  .object({
    scope: filters,
    period,
    blocks: z
      .array(block)
      .min(1)
      .max(MAX_BLOCKS)
      .refine(
        (blocks) => new Set(blocks.map((b) => b.id)).size === blocks.length,
        'Block IDs must be unique'
      ),
    records: z
      .array(reportRecords)
      .max(MAX_RECORDS)
      .refine(
        (records) => new Set(records.map((r) => r.id)).size === records.length,
        'Records IDs must be unique'
      )
      .optional(),
    includeTraces: z.boolean().optional()
  })
  .strict() satisfies z.ZodType<TemplateDefinition>;
