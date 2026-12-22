import { isNumericType } from '@/utils/recordFormat';
import type {
  FieldType,
  RecordFilter,
  RecordFilterOp,
  VisibleField
} from '@/types/record';

const OPS: Record<
  'text' | 'ordered' | 'boolean',
  { op: RecordFilterOp; label: string }[]
> = {
  text: [
    { op: 'is', label: 'is' },
    { op: 'is_not', label: 'is not' },
    { op: 'contains', label: 'contains' },
    { op: 'is_empty', label: 'is empty' },
    { op: 'has_problem', label: 'has a problem' }
  ],
  ordered: [
    { op: 'is', label: 'is' },
    { op: 'gt', label: 'is more than' },
    { op: 'lt', label: 'is less than' },
    { op: 'between', label: 'is between' },
    { op: 'is_empty', label: 'is empty' },
    { op: 'has_problem', label: 'has a problem' }
  ],
  boolean: [
    { op: 'is', label: 'is' },
    { op: 'is_empty', label: 'is empty' }
  ]
};

export function opsFor(type: FieldType) {
  if (type === 'boolean') {
    return OPS.boolean;
  }
  return isNumericType(type) || type === 'date' || type === 'datetime'
    ? OPS.ordered
    : OPS.text;
}

export const NO_VALUE: ReadonlySet<RecordFilterOp> = new Set([
  'is_empty',
  'has_problem'
]);

export type FilterDraft = {
  field: string;
  op: RecordFilterOp;
  value: string;
  high: string;
};

export function toFilter(
  draft: FilterDraft,
  type: FieldType
): RecordFilter | null {
  if (NO_VALUE.has(draft.op)) {
    return { field: draft.field, op: draft.op };
  }
  if (!draft.value.trim()) {
    return null;
  }
  const typed = (v: string) => (isNumericType(type) ? Number(v) : v.trim());
  if (draft.op === 'between') {
    if (!draft.high.trim()) {
      return null;
    }
    return {
      field: draft.field,
      op: 'between',
      value: [typed(draft.value), typed(draft.high)] as [number, number]
    };
  }
  return { field: draft.field, op: draft.op, value: typed(draft.value) };
}

export function describeFilter(
  filter: RecordFilter,
  fields: Map<string, VisibleField>
) {
  const field = fields.get(filter.field);
  const label = field?.label ?? filter.field;
  const op =
    (field ? opsFor(field.type) : OPS.text).find((o) => o.op === filter.op)
      ?.label ?? filter.op;
  if (NO_VALUE.has(filter.op)) {
    return `${label} ${op}`;
  }
  const value = Array.isArray(filter.value)
    ? filter.value.join(' and ')
    : String(filter.value);
  return `${label} ${op} ${value}`;
}
