// Only structure is validated at ingest. Unparseable formulas are recorded on
// their line by the worker instead, so one typo can't lose a whole trace.

import z from 'zod';
import { CALCULATION_VERSION, isValidKey, MAX_FORMULA_LENGTH } from 'calc';

const redactedMarker = z.object({ __redacted: z.literal(true) });

const highlight = z.enum(['danger', 'warn', 'success', 'info', 'muted']);

const key = z.string().refine(isValidKey, {
  message:
    'Keys are lower-case letters, digits and _, start with a letter, are at most 64 characters, and can’t be a function name or and/or/not'
});

const value = z.union([
  z.number(),
  z.string().max(256),
  z.boolean(),
  z.null(),
  redactedMarker
]);

// A number, or a formula of earlier keys; null when it wasn't calculated.
const operand = z.union([
  z.number(),
  z.string().max(MAX_FORMULA_LENGTH),
  z.null()
]);

const tolerance = z.union([
  z.number().nonnegative(),
  z.string().regex(/^\d+(\.\d+)?%$/, {
    message: 'A percentage tolerance looks like "0.1%"'
  })
]);

const alerts = z.enum(['none', 'warn', 'error']);
const places = z.number().int().min(0).max(6);
const unit = z.string().min(1).max(32);
const label = z.string().max(256);

const expected = z.object({
  value,
  source: z.string().max(256).optional(),
  tolerance: tolerance.optional(),
  level: z.enum(['warn', 'error']).optional(),
  reason: z.string().max(512).optional()
});

const input = z.object({
  key,
  label: label.optional(),
  value,
  unit: unit.optional(),
  places: places.optional(),
  source: z.string().max(256).optional(),
  sourceSpan: z.string().max(500).optional(),
  description: z.string().max(1000).optional()
});

const line = z.object({
  key,
  label: label.optional(),
  value: value.optional(),
  formula: z.string().max(MAX_FORMULA_LENGTH).nullable().optional(),
  quantity: operand.optional(),
  rate: operand.optional(),
  times: operand.optional(),
  quantityUnit: unit.optional(),
  rateUnit: unit.optional(),
  unit: unit.optional(),
  places: places.optional(),
  kind: z
    .enum(['charge', 'step', 'working', 'subtotal', 'total', 'info'])
    .optional(),
  primary: z.boolean().optional(),
  tags: z.array(z.string().min(1).max(64)).max(10).optional(),
  highlight: highlight.optional(),
  detail: z.string().max(512).optional(),
  explain: z.string().max(512).optional(),
  source: z.string().max(256).optional(),
  sourceSpan: z.string().max(500).optional(),
  expected: expected.optional(),
  tolerance: tolerance.optional(),
  alerts: alerts.optional()
});

const columnLabels = z
  .object({
    charge: label,
    quantity: label,
    rate: label,
    amount: label,
    step: label,
    working: label,
    value: label
  })
  .partial();

export const calculation = z
  .object({
    version: z.literal(CALCULATION_VERSION).optional(),
    key,
    title: label.optional(),
    layout: z.enum(['charges', 'steps']).optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/, {
        message: 'currency is an ISO 4217 code, such as AUD'
      })
      .optional(),
    places: places.optional(),
    tolerance: tolerance.optional(),
    alerts: alerts.optional(),
    alertKey: z.string().min(1).max(128).optional(),
    columnLabels: columnLabels.optional(),
    inputs: z.array(input).max(100).optional(),
    lines: z.array(line).min(1).max(200),
    notes: z.array(z.string().max(1000)).max(20).optional(),
    summary: z
      .array(
        z.object({
          text: z.string().max(512),
          highlight: highlight.optional()
        })
      )
      .max(20)
      .optional()
  })
  .superRefine((calc, ctx) => {
    const seen = new Set<string>();
    const keys = [
      ...(calc.inputs ?? []).map((i, n) => ({
        key: i.key,
        path: ['inputs', n, 'key']
      })),
      ...calc.lines.map((l, n) => ({ key: l.key, path: ['lines', n, 'key'] }))
    ];
    for (const { key: k, path } of keys) {
      if (seen.has(k)) {
        ctx.addIssue({
          code: 'custom',
          message: `The key "${k}" is used more than once in this calculation`,
          path
        });
      }
      seen.add(k);
    }
  });

export const calculations = z
  .array(calculation)
  .min(1)
  .max(20)
  .superRefine((list, ctx) => {
    const keys = new Set<string>();
    list.forEach((calc, i) => {
      if (keys.has(calc.key)) {
        ctx.addIssue({
          code: 'custom',
          message: `Two calculations on one table side share the key "${calc.key}"`,
          path: [i, 'key']
        });
      }
      keys.add(calc.key);
    });
    // Every line and note is a row; a table side holds 500.
    const rows = list.reduce(
      (n, calc) => n + calc.lines.length + (calc.notes?.length ?? 0),
      0
    );
    if (rows > 500) {
      ctx.addIssue({
        code: 'custom',
        message: `These calculations draw ${rows} rows; a table side holds at most 500`
      });
    }
  });

export type CalculationInput = z.infer<typeof calculation>;
