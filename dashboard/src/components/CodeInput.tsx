import { useState } from 'react';

import { fieldFocusedEdge } from './fieldStyles';

export const CODE_LENGTH = 6;

// One invisible input over the boxes, so paste, autofill and screen readers work.
export default function CodeInput({
  id,
  inputRef,
  value,
  disabled,
  misses,
  onChange
}: {
  id: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  value: string;
  disabled: boolean;
  misses: number;
  onChange: (typed: string) => void;
}) {
  const [focused, setFocused] = useState(false);

  function toEnd(input: HTMLInputElement) {
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }

  const current = Math.min(value.length, CODE_LENGTH - 1);

  return (
    <div className="relative">
      {/* Keyed by misses to replay the shake; only the boxes, so the input keeps the cursor. */}
      <div
        key={misses}
        aria-hidden
        className={`grid grid-cols-6 gap-2 ${misses ? 'code-shake' : ''}`}
      >
        {Array.from({ length: CODE_LENGTH }, (_, i) => {
          const digit = value[i];
          const active = focused && !disabled && i === current;
          return (
            <div
              key={i}
              className={`flex h-12 items-center justify-center rounded-control border bg-bg-input font-mono text-xl font-medium text-text-primary transition-[border-color,box-shadow,opacity] duration-150 ${
                active
                  ? fieldFocusedEdge
                  : digit
                    ? 'border-border-strong'
                    : 'border-border'
              } ${disabled ? 'opacity-60' : ''}`}
            >
              {digit ??
                (active && (
                  <span className="code-caret h-5 w-px bg-text-primary" />
                ))}
            </div>
          );
        })}
      </div>
      <input
        id={id}
        ref={inputRef}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        maxLength={CODE_LENGTH}
        value={value}
        disabled={disabled}
        onFocus={(e) => {
          setFocused(true);
          toEnd(e.currentTarget);
        }}
        onBlur={() => setFocused(false)}
        onSelect={(e) => toEnd(e.currentTarget)}
        onChange={(e) =>
          onChange(e.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))
        }
        // text-base: under 16px, iOS zooms the page in on focus.
        className="absolute inset-0 size-full cursor-text bg-transparent text-base text-transparent caret-transparent outline-none selection:bg-transparent disabled:cursor-not-allowed"
      />
    </div>
  );
}
