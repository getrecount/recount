import { useMemo, useState } from 'react';
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';

import CopyButton from './CopyButton';
import Panel, { type PanelTone } from './Panel';

type Primitive = string | number | boolean | null;

type Row =
  | {
      kind: 'open';
      path: string;
      depth: number;
      label: string | null;
      bracket: '{' | '[';
      collapsed: boolean;
      count: number;
      comma: boolean;
    }
  | {
      kind: 'close';
      path: string;
      depth: number;
      bracket: '}' | ']';
      comma: boolean;
    }
  | {
      kind: 'value';
      path: string;
      depth: number;
      label: string | null;
      value: Primitive;
      comma: boolean;
    };

function isContainer(v: unknown): v is Record<string, unknown> | unknown[] {
  return v !== null && typeof v === 'object';
}

function entriesOf(
  v: Record<string, unknown> | unknown[]
): [string, unknown][] {
  return Array.isArray(v)
    ? v.map((item, i) => [String(i), item] as [string, unknown])
    : Object.entries(v);
}

/**
 * Every container path, so expand-all / collapse-all can address them.
 * Paths are built from child *position*, not key, so a literal key like
 * "a.b" can't collide with a nested { a: { b } }.
 */
function containerPaths(value: unknown): string[] {
  const paths: string[] = [];
  const walk = (v: unknown, path: string) => {
    if (!isContainer(v)) {
      return;
    }
    const entries = entriesOf(v);
    if (entries.length > 0) {
      paths.push(path);
    }
    entries.forEach(([, child], i) => walk(child, `${path}.${i}`));
  };
  walk(value, '$');
  return paths;
}

/**
 * Walks the value into a flat list of rendered lines, skipping the subtree of
 * any collapsed container so line numbers always match what's on screen.
 */
function flatten(value: unknown, collapsed: Set<string>): Row[] {
  const rows: Row[] = [];

  const walk = (
    v: unknown,
    label: string | null,
    path: string,
    depth: number,
    comma: boolean
  ) => {
    if (!isContainer(v)) {
      rows.push({
        kind: 'value',
        path,
        depth,
        label,
        value: v as Primitive,
        comma
      });
      return;
    }

    const entries = entriesOf(v);
    const isArray = Array.isArray(v);
    const isCollapsed = collapsed.has(path) || entries.length === 0;

    rows.push({
      kind: 'open',
      path,
      depth,
      label,
      bracket: isArray ? '[' : '{',
      collapsed: isCollapsed,
      count: entries.length,
      comma
    });

    if (isCollapsed) {
      return;
    }

    entries.forEach(([k, child], i) => {
      walk(
        child,
        isArray ? null : k,
        `${path}.${i}`,
        depth + 1,
        i < entries.length - 1
      );
    });

    rows.push({
      kind: 'close',
      path: `${path}#close`,
      depth,
      bracket: isArray ? ']' : '}',
      comma
    });
  };

  walk(value, null, '$', 0, false);
  return rows;
}

function ValueToken({ value }: { value: Primitive }) {
  if (typeof value === 'string') {
    return <span className="text-syntax-string">"{value}"</span>;
  }
  return <span className="text-syntax-number">{String(value)}</span>;
}

function Key({ label }: { label: string }) {
  return (
    <>
      <span className="text-syntax-key">"{label}"</span>
      <span className="text-syntax-punct">: </span>
    </>
  );
}

export default function JsonView({
  value,
  code,
  label,
  tone,
  meta,
  footer
}: {
  value: unknown;
  code: string;
  label: string;
  tone?: PanelTone;
  meta?: string;
  footer?: React.ReactNode;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const allPaths = useMemo(() => containerPaths(value), [value]);
  const rows = useMemo(() => flatten(value, collapsed), [value, collapsed]);

  const allCollapsed = allPaths.length > 0 && collapsed.size >= allPaths.length;
  const gutter = `${String(rows.length).length}ch`;

  const toggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) {
        next.add(path);
      }
      return next;
    });

  return (
    <Panel
      label={label}
      tone={tone}
      meta={meta}
      bodyClassName=""
      footer={footer}
      actions={
        <div className="flex items-center gap-1">
          {allPaths.length > 0 && (
            <button
              onClick={() =>
                setCollapsed(allCollapsed ? new Set() : new Set(allPaths))
              }
              title={allCollapsed ? 'Expand all' : 'Collapse all'}
              className="text-text-muted transition-colors hover:text-text-primary"
            >
              {allCollapsed ? (
                <ChevronsUpDown size={13} />
              ) : (
                <ChevronsDownUp size={13} />
              )}
            </button>
          )}
          <CopyButton text={code} size={13} />
        </div>
      }
    >
      <div className="overflow-x-auto py-3 font-mono text-xs leading-[1.7]">
        {rows.map((row, i) => {
          const isToggleable = row.kind === 'open' && row.count > 0;
          return (
            <div
              key={row.path}
              className={`flex px-4 ${isToggleable ? 'cursor-pointer' : ''} hover:bg-text-primary/[0.035]`}
              onClick={isToggleable ? () => toggle(row.path) : undefined}
            >
              <span
                className="mr-5 shrink-0 select-none text-right text-syntax-gutter"
                style={{ width: gutter }}
              >
                {i + 1}
              </span>
              <span
                className="whitespace-pre"
                style={{ paddingLeft: row.depth * 16 }}
              >
                <span className="inline-flex w-4 shrink-0 align-middle">
                  {isToggleable && (
                    <ChevronRight
                      size={11}
                      className={`text-syntax-punct transition-transform ${
                        row.kind === 'open' && !row.collapsed ? 'rotate-90' : ''
                      }`}
                    />
                  )}
                </span>
                {row.kind === 'close' ? (
                  <span className="text-syntax-punct">
                    {row.bracket}
                    {row.comma ? ',' : ''}
                  </span>
                ) : row.kind === 'value' ? (
                  <>
                    {row.label !== null && <Key label={row.label} />}
                    <ValueToken value={row.value} />
                    {row.comma && <span className="text-syntax-punct">,</span>}
                  </>
                ) : (
                  <>
                    {row.label !== null && <Key label={row.label} />}
                    <span className="text-syntax-punct">{row.bracket}</span>
                    {row.collapsed && (
                      <>
                        <span className="text-syntax-punct">
                          {row.count > 0 ? ' … ' : ''}
                          {row.bracket === '{' ? '}' : ']'}
                          {row.comma ? ',' : ''}
                        </span>
                        {row.count > 0 && (
                          <span className="ml-2 text-syntax-gutter">
                            {row.count} {row.count === 1 ? 'item' : 'items'}
                          </span>
                        )}
                      </>
                    )}
                  </>
                )}
              </span>
            </div>
          );
        })}
      </div>
    </Panel>
  );
}
