import { useState } from 'react';

import Button from '@/components/Button';
import { isNumericType } from '@/utils/recordFormat';
import {
  NO_VALUE,
  opsFor,
  toFilter,
  type FilterDraft
} from '@/utils/recordFilters';
import type {
  RecordFilter,
  RecordFilterOp,
  VisibleField
} from '@/types/record';
import Select from '@/components/Select';
import { fieldClassName } from '@/components/fieldStyles';

// A filter on one record set field. Stacked, to fit a popover or narrow panel.

const fieldInputClass = fieldClassName('sm', 'w-full');

export default function FilterEditor({
  fields,
  onAdd,
  onCancel
}: {
  fields: VisibleField[];
  onAdd: (filter: RecordFilter) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<FilterDraft>({
    field: fields[0]?.key ?? '',
    op: 'is',
    value: '',
    high: ''
  });
  const field = fields.find((f) => f.key === draft.field) ?? fields[0];
  const ops = opsFor(field.type);
  const filter = toFilter(draft, field.type);
  const valueType = isNumericType(field.type)
    ? 'number'
    : field.type === 'date'
      ? 'date'
      : 'text';
  return (
    <form
      className="space-y-3 p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (filter) {
          onAdd(filter);
        }
      }}
    >
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <Select
          aria-label="Field"
          size="sm"
          className="w-full"
          value={draft.field}
          onChange={(e) =>
            setDraft({ ...draft, field: e.target.value, op: 'is' })
          }
        >
          {fields.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Condition"
          size="sm"
          className="w-full"
          value={draft.op}
          onChange={(e) =>
            setDraft({ ...draft, op: e.target.value as RecordFilterOp })
          }
        >
          {ops.map((o) => (
            <option key={o.op} value={o.op}>
              {o.label}
            </option>
          ))}
        </Select>
      </div>
      {!NO_VALUE.has(draft.op) && (
        <div className="flex items-center gap-2">
          {field.type === 'boolean' ? (
            <Select
              aria-label="Value"
              size="sm"
              className="w-full"
              value={draft.value}
              onChange={(e) => setDraft({ ...draft, value: e.target.value })}
            >
              <option value="">Choose…</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </Select>
          ) : (
            <input
              aria-label="Value"
              autoFocus
              placeholder="Value"
              className={fieldInputClass}
              type={valueType}
              step="any"
              value={draft.value}
              onChange={(e) => setDraft({ ...draft, value: e.target.value })}
            />
          )}
          {draft.op === 'between' && (
            <>
              <span className="text-sm text-text-muted">and</span>
              <input
                aria-label="Upper value"
                className={fieldInputClass}
                type={valueType}
                step="any"
                value={draft.high}
                onChange={(e) => setDraft({ ...draft, high: e.target.value })}
              />
            </>
          )}
        </div>
      )}
      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-control px-3 py-1.5 text-sm text-text-muted transition-colors hover:text-text-primary"
        >
          Cancel
        </button>
        <Button type="submit" size="sm" disabled={!filter}>
          Add filter
        </Button>
      </div>
    </form>
  );
}
