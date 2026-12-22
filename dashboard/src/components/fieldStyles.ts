// Shared look for inputs, selects and textareas. `sm` for dense rows, `md` for forms.
export type FieldSize = 'sm' | 'md';

// Focus is the border plus a 1px ring, so nothing shifts. Portals set
// --field-focus to their own accent.
const surface =
  'border border-border-strong bg-bg-input transition-[border-color,box-shadow]';
const focusEdge =
  'border-[var(--field-focus,var(--color-accent))] shadow-[0_0_0_1px_var(--field-focus,var(--color-accent))]';

// For controls that mark focus themselves rather than with :focus.
export const fieldFocusedEdge = focusEdge;

const base = `${surface} hover:border-text-muted/60 text-sm text-text-primary placeholder:text-text-muted focus:border-[var(--field-focus,var(--color-accent))] focus:shadow-[0_0_0_1px_var(--field-focus,var(--color-accent))] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60`;

// Matches Button's md and sm heights. Padding, not a fixed height, so a
// textarea still grows.
const sizes: Record<FieldSize, string> = {
  sm: 'px-2.5 py-[5px]',
  md: 'px-3 py-[7px]'
};

export function fieldClassName(size: FieldSize = 'md', className = '') {
  return `rounded-control ${base} ${sizes[size]} ${className}`;
}

// For a box wrapping a bare input beside an icon or swatch. Hover is disabled
// while focused, as Tailwind orders hover after focus-within.
export function fieldShellClassName(className = '') {
  return `${surface} [&:hover:not(:focus-within)]:border-text-muted/60 focus-within:border-[var(--field-focus,var(--color-accent))] focus-within:shadow-[0_0_0_1px_var(--field-focus,var(--color-accent))] ${className}`;
}
