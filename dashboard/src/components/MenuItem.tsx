import type { ButtonHTMLAttributes } from 'react';

// `highlighted` is the keyboard's row; `selected` is the menu's current value.
export default function MenuItem({
  highlighted = false,
  selected = false,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  highlighted?: boolean;
  selected?: boolean;
}) {
  const tone = highlighted
    ? 'bg-text-primary/[0.06] text-text-primary'
    : `hover:bg-text-primary/[0.06] hover:text-text-primary ${selected ? 'text-text-primary' : 'text-text-secondary'}`;
  return (
    <button
      type="button"
      className={`block w-full shrink-0 truncate rounded-control px-2.5 py-1.5 text-left text-sm transition-colors ${selected ? 'font-medium' : ''} ${tone} ${className ?? ''}`}
      {...props}
    />
  );
}
