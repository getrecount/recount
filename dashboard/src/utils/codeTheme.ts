import type { PrismTheme } from 'prism-react-renderer';

// Uses CSS vars, so it follows the ambient theme, including portal branding.
export const codeTheme: PrismTheme = {
  plain: {
    color: 'var(--color-text-secondary)',
    backgroundColor: 'transparent'
  },
  styles: [
    {
      types: ['punctuation', 'operator'],
      style: { color: 'var(--color-syntax-punct)' }
    },
    { types: ['property'], style: { color: 'var(--color-syntax-key)' } },
    { types: ['string'], style: { color: 'var(--color-syntax-string)' } },
    {
      types: ['number', 'boolean', 'null'],
      style: { color: 'var(--color-syntax-number)' }
    },
    { types: ['keyword'], style: { color: 'var(--color-syntax-number)' } },
    { types: ['function'], style: { color: 'var(--color-accent)' } }
  ]
};
