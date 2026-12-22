import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  linkOptions,
  useMatchRoute,
  useNavigate,
  useParams,
  useSearch,
  type LinkOptions
} from '@tanstack/react-router';
import { Search, X } from 'lucide-react';

import { useAuth } from '@/auth';
import { getTraces } from '@/api/traces';
import { getTraceGroups } from '@/api/traceGroups';
import { queryKeys } from '@/api/queryKeys';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useProjects } from '@/hooks/useTeamQueries';
import { MAX_PERIOD_DAYS } from '@/utils/traceRange';

type Destination = {
  key: string;
  label: string;
  // "Trace", "Project".
  group: string;
  link: LinkOptions;
};

const isMac =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad/.test(navigator.userAgent);

const MAX_TRACE_NAMES = 5;

function useProjectPlaces(teamId: string): Destination[] {
  const projects = useProjects(teamId).data ?? [];
  return projects.map((p) => ({
    key: `project:${p.id}`,
    label: p.name,
    group: 'Project',
    link: linkOptions({
      to: '/$teamId/$projectSlug/traces',
      params: { teamId, projectSlug: p.slug },
      search: { page: 1 }
    })
  }));
}

// Read from trace groups (one per name and environment) so a busy name can't
// crowd out the rest. Fetched once per project and filtered client-side.
function useLiveTraceNames(
  teamId: string,
  projectSlug: string | undefined,
  enabled: boolean
): string[] {
  const { getToken } = useAuth();
  const query = useQuery({
    queryKey: queryKeys.traceGroups(teamId, projectSlug ?? '', undefined, {
      names: true
    }),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
      const now = Date.now();
      return getTraceGroups(token, teamId, projectSlug!, {
        from: day(now - (MAX_PERIOD_DAYS - 1) * 86_400_000),
        to: day(now),
        signal
      });
    },
    enabled: enabled && !!projectSlug,
    staleTime: 5 * 60_000,
    select: (groups) => [...new Set(groups.map((g) => g.name))]
  });
  return query.data ?? [];
}

// Sandbox traces are too short-lived for groups, so search the first page of
// traces instead. A sandbox keeps only its latest 100.
function useSandboxTraceNames(
  teamId: string,
  projectSlug: string | undefined,
  needle: string,
  enabled: boolean
): string[] {
  const { getToken } = useAuth();
  const search = useDebouncedValue(needle, 200);
  const params = { page: 1, search, sandbox: true, filter: [] };
  const query = useQuery({
    queryKey: queryKeys.traces(teamId, projectSlug ?? '', undefined, params),
    queryFn: async ({ signal }) => {
      const token = await getToken();
      if (!token) {
        throw new Error('Not authenticated');
      }
      return getTraces(token, teamId, projectSlug!, { ...params, signal });
    },
    enabled: enabled && !!projectSlug && !!search,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    select: (page) => [...new Set(page.data.map((t) => t.name))]
  });
  return query.data ?? [];
}

// Prefix matches first. Sandbox names on the sandbox list, live ones elsewhere.
function useTraceNames(
  teamId: string,
  projectSlug: string | undefined,
  needle: string,
  sandbox: boolean
): string[] {
  const live = useLiveTraceNames(teamId, projectSlug, !sandbox && !!needle);
  const inSandbox = useSandboxTraceNames(
    teamId,
    projectSlug,
    needle,
    sandbox && !!needle
  );
  if (!needle) {
    return [];
  }
  const lower = needle.toLowerCase();
  const found = (sandbox ? inSandbox : live).filter((name) =>
    name.toLowerCase().includes(lower)
  );
  const starts = found.filter((name) => name.toLowerCase().startsWith(lower));
  const rest = found.filter((name) => !name.toLowerCase().startsWith(lower));
  return [...starts, ...rest].slice(0, MAX_TRACE_NAMES);
}

// Session storage, so the query survives a reload in this tab only.
const storageKey = (teamId: string) => `recount:search:${teamId}`;

function readStored(teamId: string): string {
  try {
    return sessionStorage.getItem(storageKey(teamId)) ?? '';
  } catch {
    return '';
  }
}

function writeStored(teamId: string, query: string) {
  try {
    if (query) {
      sessionStorage.setItem(storageKey(teamId), query);
    } else {
      sessionStorage.removeItem(storageKey(teamId));
    }
  } catch {
    // Storage unavailable.
  }
}

// Searches trace names in the current project, then the team's projects. On
// a traces list the box mirrors the list's name filter, so the two never disagree.
export default function GlobalSearch({ teamId }: { teamId: string }) {
  const navigate = useNavigate();
  const { projectSlug } = useParams({ strict: false });
  const matchRoute = useMatchRoute();
  const sandbox = !!matchRoute({ to: '/$teamId/$projectSlug/traces/sandbox' });
  const onTracesList =
    sandbox || !!matchRoute({ to: '/$teamId/$projectSlug/traces' });
  const { name: listName } = useSearch({ strict: false }) as {
    name?: string;
  };
  const places = useProjectPlaces(teamId);
  const [query, setQuery] = useState(() =>
    onTracesList ? (listName ?? '') : readStored(teamId)
  );
  useEffect(() => {
    writeStored(teamId, query);
  }, [teamId, query]);

  // Sync to the traces list's name filter when it changes.
  const listKey = onTracesList
    ? `${projectSlug}:${sandbox}:${listName ?? ''}`
    : null;
  const [syncedListKey, setSyncedListKey] = useState(listKey);
  if (listKey !== syncedListKey) {
    setSyncedListKey(listKey);
    if (listKey !== null && (listName ?? '') !== query) {
      setQuery(listName ?? '');
    }
  }
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const close = useCallback(() => {
    setOpen(false);
    setActive(0);
  }, []);

  // On a traces list, also clears its name filter.
  const clear = () => {
    setQuery('');
    setActive(0);
    if (onTracesList && listName) {
      navigate({
        to: '.',
        search: (prev) => ({ ...prev, name: undefined, page: 1 }),
        replace: true
      });
    }
    inputRef.current?.focus();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (isMac ? e.metaKey : e.ctrlKey)) {
        e.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const typed = query.trim();
  const needle = typed.toLowerCase();
  const traceNames = useTraceNames(teamId, projectSlug, typed, sandbox);

  // From a traces list, keeps its other filters and period.
  const tracesNamed = (name: string): LinkOptions => {
    const search = onTracesList
      ? (prev: Record<string, unknown>) => ({ ...prev, page: 1, name })
      : { page: 1, name };
    return sandbox
      ? linkOptions({
          to: '/$teamId/$projectSlug/traces/sandbox',
          params: { teamId, projectSlug: projectSlug! },
          search
        })
      : linkOptions({
          to: '/$teamId/$projectSlug/traces',
          params: { teamId, projectSlug: projectSlug! },
          search
        });
  };

  // Pages aren't here: the sidebar already lists every one.
  const matchedPlaces = places.filter((d) =>
    d.label.toLowerCase().includes(needle)
  );
  const matches: Destination[] = !needle
    ? []
    : projectSlug
      ? [
          ...traceNames.map((name) => ({
            key: `trace:${name}`,
            label: name,
            group: sandbox ? 'Sandbox trace' : 'Trace',
            link: tracesNamed(name)
          })),
          ...matchedPlaces,
          {
            key: 'traces-matching',
            label: `Traces matching “${typed}”`,
            group: 'Search',
            link: tracesNamed(typed)
          }
        ]
      : matchedPlaces;
  const listOpen = open && !!needle;
  const current = Math.min(active, Math.max(0, matches.length - 1));
  // By position: trace names can hold spaces, ids can't.
  const optionId = (i: number) => `${listId}-${i}`;

  const go = (d: Destination) => {
    navigate(d.link);
    close();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive(Math.max(0, Math.min(current + 1, matches.length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(Math.max(current - 1, 0));
    } else if (e.key === 'Enter' && listOpen && matches[current]) {
      e.preventDefault();
      go(matches[current]);
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      close();
      e.currentTarget.blur();
    }
  };

  return (
    // On a phone, just an icon until tapped, then full width.
    <div className="relative">
      <label className="group flex h-8 w-8 cursor-text items-center gap-2 rounded-control bg-text-primary/[0.06] px-[9px] ring-1 ring-inset ring-border transition-colors focus-within:bg-text-primary/[0.09] focus-within:ring-accent/60 hover:bg-text-primary/[0.09] max-md:focus-within:fixed max-md:focus-within:inset-x-3 max-md:focus-within:top-3 max-md:focus-within:z-50 max-md:focus-within:w-auto max-md:focus-within:bg-bg-elevated md:w-56 md:px-3 xl:w-64">
        <Search aria-hidden size={14} className="shrink-0 text-text-muted" />
        <input
          ref={inputRef}
          role="combobox"
          aria-label="Search"
          aria-expanded={listOpen}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            listOpen && matches[current] ? optionId(current) : undefined
          }
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          // List picks keep focus here (mousedown), so this only fires on real blur.
          onBlur={close}
          onKeyDown={onKeyDown}
          placeholder={
            projectSlug ? 'Search traces, projects…' : 'Search projects…'
          }
          className="min-w-0 flex-1 bg-transparent text-[13px] text-text-primary outline-none placeholder:text-text-muted"
        />
        {!query && (
          <kbd
            aria-hidden
            className="hidden shrink-0 font-mono text-[11px] text-text-muted xl:block"
          >
            {isMac ? '⌘K' : 'Ctrl K'}
          </kbd>
        )}
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            // Keeps focus in the input.
            onMouseDown={(e) => e.preventDefault()}
            onClick={clear}
            className="shrink-0 text-text-muted transition-colors hover:text-text-primary max-md:hidden max-md:group-focus-within:block"
          >
            <X size={13} />
          </button>
        )}
      </label>

      {listOpen && (
        <div
          id={listId}
          role="listbox"
          aria-label="Results"
          className="popover-panel absolute right-0 top-full z-50 mt-1.5 flex max-h-96 w-80 flex-col overflow-y-auto rounded-surface border border-border bg-bg-elevated p-1 shadow-xl shadow-black/30 light:bg-bg-surface light:shadow-black/10 max-md:fixed max-md:inset-x-3 max-md:top-12 max-md:w-auto"
        >
          {matches.length === 0 ? (
            <p className="px-2.5 py-2 text-[13px] text-text-muted">
              Nothing matches &ldquo;{typed}&rdquo;
            </p>
          ) : (
            matches.map((d, i) => (
              <div
                key={d.key}
                id={optionId(i)}
                role="option"
                aria-selected={i === current}
                // Keeps focus, so blur doesn't close the list before the click lands.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => go(d)}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-control px-2.5 py-1.5 text-[13px] ${i === current ? 'bg-text-primary/[0.06] text-text-primary' : 'text-text-secondary'}`}
              >
                <span className="truncate">{d.label}</span>
                <span className="shrink-0 text-xs text-text-muted">
                  {d.group}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
