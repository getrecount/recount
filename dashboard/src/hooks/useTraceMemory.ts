import { useMemo, useState } from 'react';

import { useResolvedTeamId } from '@/contexts/TeamContext';
import { useRouteSlugs } from '@/contexts/PortalBrandingContext';
import {
  parsePeriodSearch,
  periodCovers,
  periodFromSearch,
  rangeCovering,
  type TraceRangeDays
} from '@/utils/traceRange';

// Remembers trace filters across navigation. The environment is a standing
// choice, so it goes in localStorage; searches go in sessionStorage so they
// don't leak into a fresh visit. Storage access is guarded: it can throw in
// private windows.

export type TraceListMemory = {
  name?: string;
  filter?: string[];
  match?: 'any';
  range?: TraceRangeDays;
  from?: string;
  to?: string;
  view?: 'grouped' | 'all';
};

export type TraceGroupMemory = {
  range?: TraceRangeDays;
  from?: string;
  to?: string;
  filter?: string[];
  match?: 'any';
  status?: 'error' | 'warn';
};

function read<T>(storage: () => Storage, key: string): T | null {
  try {
    const raw = storage().getItem(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

function write(storage: () => Storage, key: string, value: unknown) {
  try {
    storage().setItem(key, JSON.stringify(value));
  } catch {
    // Storage is optional: the page still works from its URL.
  }
}

function filters(value: unknown): string[] | undefined {
  const list = Array.isArray(value)
    ? value.filter((f): f is string => typeof f === 'string' && !!f)
    : [];
  return list.length ? list : undefined;
}

const local = () => window.localStorage;
const session = () => window.sessionStorage;

function storedEnvironment(key: string): string {
  const env = read<unknown>(local, key);
  return typeof env === 'string' ? env : '';
}

export function useTraceMemory(sandbox = false) {
  const teamId = useResolvedTeamId();
  const { projectSlug, portalSlug } = useRouteSlugs();
  // Portals and sandbox runs each keep their own memory.
  const scope = [
    'recount.traces',
    teamId ?? '',
    projectSlug ?? '',
    portalSlug ? `portal:${portalSlug}` : '',
    sandbox ? 'sandbox' : ''
  ].join('/');
  const envKey = `${scope}.env`;

  // Also in state, so a change re-renders immediately.
  const [environment, setEnvironmentState] = useState(() =>
    storedEnvironment(envKey)
  );
  const [loadedKey, setLoadedKey] = useState(envKey);
  if (loadedKey !== envKey) {
    setLoadedKey(envKey);
    setEnvironmentState(storedEnvironment(envKey));
  }

  const helpers = useMemo(() => {
    const listKey = `${scope}.list`;
    const groupKey = (name: string, env: string | null) =>
      `${scope}.group.${JSON.stringify([name, env])}`;

    // Stored values may be stale or tampered with; validate as URL input.
    const listSearch = (): TraceListMemory => {
      const m = read<Record<string, unknown>>(session, listKey) ?? {};
      return {
        name: typeof m.name === 'string' && m.name ? m.name : undefined,
        filter: filters(m.filter),
        match: m.match === 'any' ? 'any' : undefined,
        ...parsePeriodSearch(m),
        view: m.view === 'grouped' || m.view === 'all' ? m.view : undefined
      };
    };
    const groupSearch = (
      name: string,
      env: string | null
    ): TraceGroupMemory => {
      const m =
        read<Record<string, unknown>>(session, groupKey(name, env)) ?? {};
      return {
        ...parsePeriodSearch(m),
        filter: filters(m.filter),
        match: m.match === 'any' ? 'any' : undefined,
        status:
          m.status === 'error' || m.status === 'warn' ? m.status : undefined
      };
    };

    return {
      setEnvironment: (env: string) => {
        setEnvironmentState(env);
        write(local, envKey, env);
      },
      saveListSearch: (search: TraceListMemory) =>
        write(session, listKey, search),
      saveGroupSearch: (
        name: string,
        env: string | null,
        search: TraceGroupMemory
      ) => write(session, groupKey(name, env), search),
      // From the first page. `overrides` carry the current page's shared
      // window and filters.
      backToListSearch: (overrides: TraceListMemory = {}) => ({
        ...listSearch(),
        ...overrides,
        page: 1
      }),
      // Widens the range if needed so the group still lists `runDates`.
      backToGroupSearch: (
        name: string,
        env: string | null,
        runDates: [string, ...string[]],
        timezone: string
      ): TraceGroupMemory => {
        const left = groupSearch(name, env);
        const period = periodFromSearch(left);
        if (runDates.every((d) => periodCovers(period, d, timezone))) {
          return left;
        }
        // A range ends today, so one reaching the oldest reaches them all.
        const oldest = runDates.reduce((a, b) => (a < b ? a : b));
        const min = rangeCovering(oldest, timezone);
        return {
          ...left,
          ...parsePeriodSearch({
            range: left.range && left.range > min ? left.range : min
          })
        };
      }
    };
  }, [scope, envKey]);

  // '' for all environments.
  return { environment, ...helpers };
}
