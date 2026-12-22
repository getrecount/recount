import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';

import { PageChromeProvider } from '@/components/PageHeader';
import { useTraceWord } from './useTraceWord';

describe('useTraceWord', () => {
  it('says trace in the dashboard', () => {
    const { result } = renderHook(() => useTraceWord());
    expect(result.current).toEqual({
      one: 'trace',
      many: 'traces',
      One: 'Trace',
      Many: 'Traces'
    });
  });

  it('says run in a portal, whose members never see traces', () => {
    const { result } = renderHook(() => useTraceWord(), {
      wrapper: ({ children }) => (
        <PageChromeProvider value="portal">{children}</PageChromeProvider>
      )
    });
    expect(result.current.many).toBe('runs');
    expect(result.current.One).toBe('Run');
  });
});
