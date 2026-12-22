import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

import { useStoredToggle } from './useStoredToggle';

describe('useStoredToggle', () => {
  beforeEach(() => localStorage.clear());

  it('starts off, and is kept as it was left', () => {
    const first = renderHook(() => useStoredToggle('k'));
    expect(first.result.current[0]).toBe(false);

    act(() => first.result.current[1]());
    expect(first.result.current[0]).toBe(true);

    const next = renderHook(() => useStoredToggle('k'));
    expect(next.result.current[0]).toBe(true);

    act(() => next.result.current[1]());
    expect(renderHook(() => useStoredToggle('k')).result.current[0]).toBe(
      false
    );
  });

  it('keeps each key apart', () => {
    const a = renderHook(() => useStoredToggle('a'));
    act(() => a.result.current[1]());

    expect(renderHook(() => useStoredToggle('b')).result.current[0]).toBe(
      false
    );
  });
});
