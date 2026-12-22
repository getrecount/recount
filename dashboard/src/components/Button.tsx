import { Loader2 } from 'lucide-react';

import { focusRing } from './focusRing';

// secondary-danger turns red only on hover, for a destructive action among others.
type Variant =
  'primary' | 'secondary' | 'secondary-danger' | 'accent' | 'danger';

// md 36px, sm 32px (matching fieldStyles), xs 28px for table rows.
type Size = 'xs' | 'sm' | 'md';

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  loading?: boolean;
  variant?: Variant;
  size?: Size;
};

const sizes: Record<Size, string> = {
  xs: 'h-7 px-2.5 text-xs',
  sm: 'h-8 px-3.5 text-[13px]',
  md: 'h-9 px-4 text-sm'
};

// not-disabled rather than enabled, which only form controls match, so a
// Link styled as a button gets hover too.
const styles: Record<Variant, string> = {
  primary:
    'border border-btn-primary-border bg-btn-primary-bg text-btn-primary-text not-disabled:hover:bg-btn-primary-bg-hover not-disabled:active:bg-btn-primary-bg',
  secondary:
    'border border-border-strong bg-bg-surface text-text-primary not-disabled:hover:bg-bg-elevated not-disabled:active:bg-bg-overlay disabled:opacity-40',
  'secondary-danger':
    'border border-border-strong bg-bg-surface text-text-primary not-disabled:hover:bg-danger/10 not-disabled:hover:text-danger not-disabled:active:bg-danger/15 disabled:opacity-40',
  accent:
    'border border-accent bg-accent text-accent-contrast not-disabled:hover:bg-accent-hover not-disabled:hover:border-accent-hover not-disabled:active:bg-accent disabled:opacity-50',
  danger:
    'border border-danger bg-transparent text-danger not-disabled:hover:bg-danger not-disabled:hover:text-white disabled:opacity-40'
};

const iconSizes: Record<Size, string> = {
  xs: 'size-7',
  sm: 'size-8',
  md: 'size-9'
};

// Also for router Links styled as buttons.
export function buttonClassName(
  variant: Variant = 'primary',
  className = '',
  size: Size = 'md'
) {
  return `flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control ${sizes[size]} font-medium transition-colors ${focusRing} disabled:cursor-not-allowed ${styles[variant]} ${className}`;
}

// Give it an aria-label.
export function iconButtonClassName(
  variant: Variant = 'secondary',
  className = '',
  size: Size = 'sm'
) {
  return `flex shrink-0 items-center justify-center rounded-control ${iconSizes[size]} transition-colors ${focusRing} disabled:cursor-not-allowed ${styles[variant]} ${className}`;
}

export default function Button({
  loading,
  disabled,
  variant = 'primary',
  size = 'md',
  children,
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      disabled={loading || disabled}
      className={buttonClassName(variant, className ?? '', size)}
      {...props}
    >
      {loading && <Loader2 size={14} className="animate-spin" />}
      {children}
    </button>
  );
}
