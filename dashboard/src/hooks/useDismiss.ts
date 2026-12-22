import {
  useEffect,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject
} from 'react';

// Closes on a click outside `ref`, or Escape.
export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void
) {
  useEffect(() => {
    if (!open) {
      return;
    }
    const onMouseDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        close();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [ref, open, close]);
}

// Adds focus handling. Escape returns focus to the button. Tabbing out closes
// it only when focus lands elsewhere: Safari clicks focus nothing, and closing
// then would swallow the click on an item.
export function usePopoverDismiss(
  ref: RefObject<HTMLElement | null>,
  buttonRef: RefObject<HTMLButtonElement | null>,
  open: boolean,
  close: () => void
) {
  useDismiss(ref, open, close);
  return {
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.key === 'Escape' && open) {
        close();
        buttonRef.current?.focus();
      }
    },
    onBlur: (e: ReactFocusEvent<HTMLElement>) => {
      const next = e.relatedTarget;
      if (open && next && !e.currentTarget.contains(next)) {
        close();
      }
    }
  };
}
