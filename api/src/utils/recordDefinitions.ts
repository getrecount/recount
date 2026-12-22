import z from 'zod';
import {
  CALCULATION_VALUES,
  FIELD_TYPES,
  MAX_PLACES,
  RECORD_LIMITS,
  RECORD_SET_RETENTIONS,
  VIEW_LIMITS,
  type RecordSetDefinition,
  type View
} from 'db';

// Rules that need the record set or scope are checked by recordSetProblems
// and viewProblems.

const name = z.string().trim().min(1).max(500);

export const scopeFilterSchema = z.discriminatedUnion('field', [
  z.object({
    field: z.literal('name'),
    op: z.enum(['is', 'contains']),
    value: name
  }),
  z.object({
    field: z.literal('environment'),
    op: z.literal('is'),
    value: z.string().trim().min(1).max(100)
  })
]);

const span = z.string().trim().min(1).max(256);

const fieldSource = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('builtin'),
    field: z.enum([
      'trace_id',
      'workflow',
      'environment',
      'time',
      'duration',
      'status',
      'alerts'
    ])
  }),
  z.object({ kind: z.literal('metadata'), key: z.string().min(1).max(64) }),
  z.object({
    kind: z.literal('json'),
    span,
    from: z.enum(['output', 'input']).optional(),
    path: z.string().min(2).max(500)
  }),
  z.object({
    kind: z.literal('table'),
    span,
    from: z.enum(['output', 'input']).optional(),
    section: z.string().trim().min(1).max(256).optional(),
    row: z.union([
      z
        .object({
          label: z.string().min(1).max(256),
          match: z.literal('prefix').optional()
        })
        .strict(),
      z.object({ index: z.number().int().min(0).max(10_000) }).strict()
    ]),
    column: z.string().min(1).max(256).optional()
  }),
  z.object({
    kind: z.literal('span_name'),
    span,
    pattern: z.string().min(1).max(200).optional()
  }),
  z
    .object({
      kind: z.literal('calculation'),
      span,
      from: z.enum(['output', 'input']).optional(),
      calculation: z.string().min(1).max(64).optional(),
      line: z.string().min(1).max(64).optional(),
      input: z.string().min(1).max(64).optional(),
      value: z.enum(CALCULATION_VALUES).optional()
    })
    .strict()
]);

const trackedField = z
  .object({
    key: z.string().min(1).max(64),
    label: z.string().trim().min(1).max(100),
    description: z.string().max(500).default(''),
    group: z.enum(['input', 'output']),
    type: z.enum(FIELD_TYPES as [string, ...string[]]),
    required: z.boolean().optional(),
    sortable: z.boolean().optional(),
    portals: z.array(z.uuid()).max(100).optional(),
    places: z.number().int().min(0).max(MAX_PLACES).optional(),
    source: fieldSource
  })
  .strict();

export const grainSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('trace') }).strict(),
  z.object({ kind: z.literal('child'), groupSpan: span }).strict()
]);

export const recordSetDefinitionSchema = z
  .object({
    scope: z.array(scopeFilterSchema).max(10),
    grain: grainSchema,
    fields: z.array(trackedField).min(1).max(RECORD_LIMITS.fieldsPerRecordSet),
    retention: z.enum(RECORD_SET_RETENTIONS as [string, ...string[]])
  })
  .strict() as unknown as z.ZodType<RecordSetDefinition>;

const filterValue = z.union([
  z.string().max(500),
  z.number().finite(),
  z.array(z.string().max(500)).max(100),
  z.tuple([z.number().finite(), z.number().finite()]),
  z.tuple([z.string().max(100), z.string().max(100)])
]);

export const viewSchema = z
  .object({
    recordSet: z.uuid(),
    columns: z
      .array(
        z
          .object({
            field: z.string().min(1).max(64),
            label: z.string().trim().min(1).max(100).optional()
          })
          .strict()
      )
      .min(1)
      .max(VIEW_LIMITS.columns),
    filters: z
      .array(
        z
          .object({
            field: z.string().min(1).max(64),
            op: z.enum([
              'is',
              'is_not',
              'in',
              'contains',
              'gt',
              'lt',
              'between',
              'is_empty',
              'has_problem'
            ]),
            value: filterValue.optional()
          })
          .strict()
      )
      .max(VIEW_LIMITS.filters),
    sort: z
      .array(
        z
          .object({
            field: z.string().min(1).max(64),
            dir: z.enum(['asc', 'desc'])
          })
          .strict()
      )
      .max(VIEW_LIMITS.sortKeys)
  })
  .strict() satisfies z.ZodType<View>;

// Local dates, inclusive.
export const dateRangeSchema = z
  .object({ start: z.iso.date(), end: z.iso.date() })
  .strict()
  .refine((r) => r.start <= r.end, 'The range must end after it starts');
