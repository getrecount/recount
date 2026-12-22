import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';

vi.mock('@tanstack/react-router', () => ({ useParams: vi.fn() }));
vi.mock('@/contexts/TeamContext', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/contexts/TeamContext')>();
  return { ...actual, useResolvedTeamId: () => 'acme' };
});

import { useParams } from '@tanstack/react-router';
import { useTraceMemory } from './useTraceMemory';

describe('useTraceMemory', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.mocked(useParams).mockReturnValue({ projectSlug: 'alpha' });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-25T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const daysAgo = (n: number) =>
    new Date(Date.UTC(2026, 8, 25 - n, 12)).toISOString();

  it('remembers the environment picked, for the next visit', () => {
    const first = renderHook(() => useTraceMemory());
    act(() => first.result.current.setEnvironment('staging'));
    expect(first.result.current.environment).toBe('staging');
    first.unmount();

    expect(renderHook(() => useTraceMemory()).result.current.environment).toBe(
      'staging'
    );
  });

  it('keeps each project, and the sandbox, to its own environment', () => {
    const live = renderHook(() => useTraceMemory());
    act(() => live.result.current.setEnvironment('staging'));

    expect(
      renderHook(() => useTraceMemory(true)).result.current.environment
    ).toBe('');
    vi.mocked(useParams).mockReturnValue({ projectSlug: 'beta' });
    expect(renderHook(() => useTraceMemory()).result.current.environment).toBe(
      ''
    );
  });

  it('goes back to the list as it was left, from the first page', () => {
    const { result } = renderHook(() => useTraceMemory());
    result.current.saveListSearch({
      name: 'Fraud',
      filter: ['country:AU'],
      range: 14,
      view: 'all'
    });

    expect(result.current.backToListSearch({ range: 30 })).toEqual({
      name: 'Fraud',
      filter: ['country:AU'],
      range: 30,
      view: 'all',
      page: 1
    });
  });

  it("stretches a group's remembered window to reach the run being left", () => {
    const { result } = renderHook(() => useTraceMemory());
    result.current.saveGroupSearch('Fraud', 'production', {
      range: 7,
      filter: ['country:AU', 'customer:ACME'],
      match: 'any',
      status: 'error'
    });

    expect(
      result.current.backToGroupSearch(
        'Fraud',
        'production',
        [daysAgo(10)],
        'UTC'
      )
    ).toEqual({
      range: 14,
      filter: ['country:AU', 'customer:ACME'],
      match: 'any',
      status: 'error'
    });
    // Another environment's group is its own - left on nothing, a week.
    expect(
      result.current.backToGroupSearch('Fraud', null, [daysAgo(1)], 'UTC')
    ).toEqual({});
  });

  it("keeps a group's longer window", () => {
    const { result } = renderHook(() => useTraceMemory());
    result.current.saveGroupSearch('Fraud', null, { range: 30 });

    expect(
      result.current.backToGroupSearch('Fraud', null, [daysAgo(1)], 'UTC').range
    ).toBe(30);
  });

  it('keeps the days a group was left on while they list every run', () => {
    const { result } = renderHook(() => useTraceMemory());
    result.current.saveGroupSearch('Fraud', null, {
      from: '2026-09-01',
      to: '2026-09-10',
      status: 'warn'
    });

    expect(
      result.current.backToGroupSearch(
        'Fraud',
        null,
        [daysAgo(20), daysAgo(16)],
        'UTC'
      )
    ).toEqual({ from: '2026-09-01', to: '2026-09-10', status: 'warn' });
  });

  it("swaps picked days that miss a run for a range that doesn't", () => {
    const { result } = renderHook(() => useTraceMemory());
    result.current.saveGroupSearch('Fraud', null, {
      from: '2026-09-01',
      to: '2026-09-10',
      status: 'warn'
    });

    // One run in the days, one after them - the range reaches both.
    expect(
      result.current.backToGroupSearch(
        'Fraud',
        null,
        [daysAgo(20), daysAgo(2)],
        'UTC'
      )
    ).toEqual({ range: 30, status: 'warn' });
  });

  it('keeps a portal apart from the project it shows', () => {
    const app = renderHook(() => useTraceMemory());
    act(() => app.result.current.setEnvironment('staging'));
    app.result.current.saveListSearch({ name: 'Fraud' });

    vi.mocked(useParams).mockReturnValue({
      projectSlug: 'alpha',
      portalSlug: 'client'
    });
    const portal = renderHook(() => useTraceMemory()).result.current;

    expect(portal.environment).toBe('');
    expect(portal.backToListSearch()).toEqual({ page: 1 });
  });

  it("drops anything stored that a page wouldn't take", () => {
    const first = renderHook(() => useTraceMemory());
    act(() => first.result.current.setEnvironment({ no: 1 } as never));
    first.result.current.saveListSearch({
      name: 3,
      filter: ['', 'a:b', 1],
      match: 'all',
      range: 9,
      from: '2026-09-10',
      to: '2026-09-01',
      view: 'x'
    } as never);
    first.result.current.saveGroupSearch('Fraud', null, {
      range: 9,
      from: '2026-02-30',
      to: '2026-03-02',
      match: 'some',
      status: 'ok'
    } as never);
    first.unmount();

    const { result } = renderHook(() => useTraceMemory());

    expect(result.current.environment).toBe('');
    expect(result.current.backToListSearch()).toEqual({
      filter: ['a:b'],
      page: 1
    });
    expect(
      result.current.backToGroupSearch('Fraud', null, [daysAgo(1)], 'UTC')
    ).toEqual({});
  });

  it('carries on without storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    const { result } = renderHook(() => useTraceMemory());
    act(() => result.current.setEnvironment('staging'));

    expect(result.current.environment).toBe('staging');
    expect(result.current.backToListSearch()).toEqual({ page: 1 });
  });
});
