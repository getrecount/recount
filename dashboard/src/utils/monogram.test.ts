import { describe, expect, it } from 'vitest';

import { monogramLetter } from './monogram';

describe('monogramLetter', () => {
  it('takes the first letter, upper-cased, past any spaces', () => {
    expect(monogramLetter('  acme energy')).toBe('A');
  });

  it('keeps an emoji whole', () => {
    expect(monogramLetter('🌱 Greenfield')).toBe('🌱');
  });

  it('is empty for a blank name', () => {
    expect(monogramLetter('   ')).toBe('');
  });
});
