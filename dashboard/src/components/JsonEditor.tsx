import { useLayoutEffect, useRef, useState } from 'react';
import { Highlight } from 'prism-react-renderer';

import ErrorMessage from './ErrorMessage';
import { fieldShellClassName } from '@/components/fieldStyles';
import { codeTheme } from '@/utils/codeTheme';

function parseError(text: string): string | null {
  try {
    JSON.parse(text);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : 'Not valid JSON';
  }
}

// Leading is set explicitly, as text-xs sets its own line height.
const codeType = 'font-mono text-xs leading-[1.7] [tab-size:2]';
// 0.75rem * 1.7
const LINE = '1.275rem';

// Shared by highlighting and textarea, or the caret drifts from the text.
const layer = `${codeType} absolute inset-0 m-0 whitespace-pre border-0 py-3 pl-3`;

// Lets the highlighting and gutter scroll past the textarea's scrollbars. The
// extra width goes on an inner span, as Chrome won't scroll into right padding.
const overscroll = 'pb-[calc(0.75rem+24px)]';
const overscrollRight = 'pr-[calc(1rem+24px)]';

// Uses insertText so undo still works; false where unsupported.
function newlineKeepingIndent(textarea: HTMLTextAreaElement): boolean {
  if (typeof document.execCommand !== 'function') {
    return false;
  }
  const { value, selectionStart } = textarea;
  const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
  const indent = /^[ \t]*/.exec(value.slice(lineStart))![0];
  const opens = /[[{]\s*$/.test(value.slice(lineStart, selectionStart));
  return document.execCommand(
    'insertText',
    false,
    `\n${indent}${opens ? '  ' : ''}`
  );
}

// A transparent textarea over highlighted text. onChange only fires with text
// that parses; the server checks the shape on save.
export default function JsonEditor<T>({
  id,
  label,
  value,
  onChange,
  onValidChange,
  rows = 16,
  hint
}: {
  id: string;
  label: string;
  value: T;
  onChange: (value: T) => void;
  onValidChange?: (valid: boolean) => void;
  rows?: number;
  hint?: React.ReactNode;
}) {
  const formatted = JSON.stringify(value, null, 2);
  // A new value from outside (save, reset) resets the text.
  const [edit, setEdit] = useState<{ base: string; text: string } | null>(null);
  const text = edit?.base === formatted ? edit.text : formatted;
  const error = parseError(text);
  const lines = text.split('\n').length;
  const highlighted = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  function handleChange(next: string) {
    const problem = parseError(next);
    onValidChange?.(problem === null);
    if (problem !== null) {
      setEdit({ base: formatted, text: next });
      return;
    }
    const parsed = JSON.parse(next) as T;
    // Keeps the text as typed: the new value formats differently.
    setEdit({ base: JSON.stringify(parsed, null, 2), text: next });
    onChange(parsed);
  }

  function followScroll() {
    const from = textarea.current;
    if (!from) {
      return;
    }
    if (highlighted.current) {
      highlighted.current.scrollTop = from.scrollTop;
      highlighted.current.scrollLeft = from.scrollLeft;
    }
    if (gutter.current) {
      gutter.current.scrollTop = from.scrollTop;
    }
  }
  // Typing past a line's end scrolls the textarea before the highlighting is
  // long enough to follow.
  useLayoutEffect(followScroll, [text]);

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text-secondary">
        {label}
      </label>
      {hint && <p className="text-xs text-text-muted">{hint}</p>}
      <div
        className={fieldShellClassName('flex overflow-hidden rounded-control')}
        style={{
          height: `calc(${Math.min(lines, rows)} * ${LINE} + 1.5rem + 10px)`
        }}
      >
        <div
          ref={gutter}
          aria-hidden
          className={`${codeType} ${overscroll} shrink-0 select-none overflow-hidden pl-4 pr-2 pt-3 text-right text-syntax-gutter`}
        >
          {Array.from({ length: lines }, (_, i) => (
            <div key={i}>{i + 1}</div>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <Highlight theme={codeTheme} code={text} language="json">
            {({ tokens, getTokenProps }) => (
              <pre
                ref={highlighted}
                aria-hidden
                className={`${layer} ${overscroll} pointer-events-none overflow-hidden text-text-secondary`}
              >
                <span className={`inline-block ${overscrollRight}`}>
                  {tokens.map((line, i) => (
                    <span key={i}>
                      {line.map((token, j) => (
                        <span key={j} {...getTokenProps({ token })} />
                      ))}
                      {'\n'}
                    </span>
                  ))}
                </span>
              </pre>
            )}
          </Highlight>
          <textarea
            ref={textarea}
            id={id}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
            value={text}
            aria-invalid={error !== null}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => handleChange(e.target.value)}
            onScroll={followScroll}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                newlineKeepingIndent(e.currentTarget)
              ) {
                e.preventDefault();
              }
            }}
            className={`${layer} resize-none overflow-auto pr-4 bg-transparent text-transparent caret-text-primary outline-none selection:bg-text-primary/20`}
          />
        </div>
      </div>
      {error && (
        <div id={`${id}-error`}>
          <ErrorMessage message={`Not valid JSON: ${error}`} />
        </div>
      )}
    </div>
  );
}
