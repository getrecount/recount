import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';

import { usePortalTypeface } from './usePortalTypeface';

describe('usePortalTypeface', () => {
  it('adds the font stylesheet once, however many pages ask for it', () => {
    renderHook(() => usePortalTypeface());
    renderHook(() => usePortalTypeface());
    expect(
      document.head.querySelectorAll('link[href*="Hanken+Grotesk"]')
    ).toHaveLength(1);
  });
});
