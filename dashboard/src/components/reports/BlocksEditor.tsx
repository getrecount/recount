import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Trash2
} from 'lucide-react';

import JsonEditor from '@/components/JsonEditor';
import { BLOCK_LABELS, blockTitle } from '@/utils/reportTemplate';
import type { Block, TemplateDefinition } from '@/types/report';
import Select from '@/components/Select';
import { fieldClassName } from '@/components/fieldStyles';

// Methodology and data integrity blocks are edited as forms; the rest as JSON
// until there's a report builder.

const inputClass = fieldClassName('sm');

// `text`, `text-2`...
function newId(type: string, blocks: Block[]): string {
  const taken = new Set(blocks.map((b) => b.id));
  let id = type.replace(/_/g, '-');
  for (let n = 2; taken.has(id); n++) {
    id = `${type.replace(/_/g, '-')}-${n}`;
  }
  return id;
}

function BlockBody({
  block,
  onChange,
  onValidChange
}: {
  block: Block;
  onChange: (block: Block) => void;
  onValidChange: (valid: boolean) => void;
}) {
  if (block.type === 'methodology' || block.type === 'data_integrity') {
    return (
      <label className="flex flex-col gap-1 text-sm text-text-secondary">
        Title (optional)
        <input
          className={inputClass}
          value={block.title ?? ''}
          maxLength={120}
          placeholder={BLOCK_LABELS[block.type]}
          onChange={(e) =>
            onChange({ ...block, title: e.target.value || undefined })
          }
        />
      </label>
    );
  }
  return (
    <JsonEditor
      id={`block-${block.id}`}
      label="Settings"
      rows={10}
      value={block}
      onValidChange={onValidChange}
      onChange={(next) =>
        onChange({
          ...(next as Block),
          id: block.id,
          type: block.type
        } as Block)
      }
    />
  );
}

export default function BlocksEditor({
  definition,
  onChange,
  onValidChange
}: {
  definition: TemplateDefinition;
  onChange: (definition: TemplateDefinition) => void;
  onValidChange: (valid: boolean) => void;
}) {
  const { blocks } = definition;
  const [open, setOpen] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<Set<string>>(new Set());
  const setBlocks = (next: Block[]) =>
    onChange({ ...definition, blocks: next });
  const markValid = (id: string, valid: boolean) => {
    const next = new Set(invalid);
    if (valid) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setInvalid(next);
    onValidChange(next.size === 0);
  };

  function add(type: 'methodology' | 'data_integrity' | 'text') {
    const id = newId(type, blocks);
    const block: Block =
      type === 'text' ? { id, type, markdown: '' } : { id, type };
    setBlocks([...blocks, block]);
    setOpen(id);
  }

  const hasRecords = (definition.records ?? []).length > 0;
  return (
    <div className="space-y-3">
      <ol className="card divide-y divide-border">
        {blocks.map((block, i) => {
          const expanded = open === block.id;
          return (
            <li key={block.id}>
              <div className="flex items-center gap-2 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : block.id)}
                  aria-expanded={expanded}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
                >
                  {expanded ? (
                    <ChevronDown
                      size={14}
                      className="shrink-0 text-text-muted"
                    />
                  ) : (
                    <ChevronRight
                      size={14}
                      className="shrink-0 text-text-muted"
                    />
                  )}
                  <span className="font-medium text-text-primary">
                    {BLOCK_LABELS[block.type]}
                  </span>
                  {blockTitle(block) && (
                    <span className="truncate text-text-muted">
                      {blockTitle(block)}
                    </span>
                  )}
                  {invalid.has(block.id) && (
                    <span className="text-xs text-danger">Not valid JSON</span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label={`Move ${BLOCK_LABELS[block.type]} up`}
                  disabled={i === 0}
                  onClick={() => {
                    const next = [...blocks];
                    next.splice(i - 1, 0, next.splice(i, 1)[0]);
                    setBlocks(next);
                  }}
                  className="rounded p-1 text-text-muted hover:text-text-primary disabled:opacity-30"
                >
                  <ArrowUp size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${BLOCK_LABELS[block.type]} down`}
                  disabled={i === blocks.length - 1}
                  onClick={() => {
                    const next = [...blocks];
                    next.splice(i + 1, 0, next.splice(i, 1)[0]);
                    setBlocks(next);
                  }}
                  className="rounded p-1 text-text-muted hover:text-text-primary disabled:opacity-30"
                >
                  <ArrowDown size={14} />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${BLOCK_LABELS[block.type]}`}
                  onClick={() => {
                    markValid(block.id, true);
                    setBlocks(blocks.filter((b) => b.id !== block.id));
                  }}
                  className="rounded p-1 text-text-muted hover:text-danger"
                >
                  <Trash2 size={14} />
                </button>
              </div>
              {expanded && (
                <div className="border-t border-border px-3 py-3">
                  <BlockBody
                    block={block}
                    onChange={(next) =>
                      setBlocks(blocks.map((b, j) => (j === i ? next : b)))
                    }
                    onValidChange={(valid) => markValid(block.id, valid)}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <Select
          aria-label="Add a block"
          size="sm"
          value=""
          onChange={(e) =>
            e.target.value && add(e.target.value as Parameters<typeof add>[0])
          }
        >
          <option value="">Add a block…</option>
          {hasRecords && (
            <>
              <option value="methodology">Methodology</option>
              <option value="data_integrity">Data integrity</option>
            </>
          )}
          <option value="text">Text</option>
        </Select>
      </div>
    </div>
  );
}
