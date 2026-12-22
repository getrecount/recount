import {
  Fragment,
  useId,
  useState,
  useRef,
  useEffect,
  type KeyboardEvent
} from 'react';
import { X, Search, Plus } from 'lucide-react';

import { buttonClassName } from './Button';
import MenuItem from './MenuItem';
import { usePageChrome } from './PageHeader';
import { fieldShellClassName } from './fieldStyles';
import {
  countMetaFilters,
  groupMetaFilters,
  MAX_META_FILTERS,
  META_FILTER_LIMIT_NOTE,
  type MetaMatch
} from '@/utils/metaFilters';
import { useTraceWord } from '@/hooks/useTraceWord';

export type MetaFilter = { key: string; value: string };

type Props = {
  nameSearch?: string;
  onNameChange?: (name: string) => void;
  metaFilters?: MetaFilter[];
  onMetaFiltersChange?: (filters: MetaFilter[]) => void;
  metaKeys?: string[];
  placeholder?: string;
  envSelect?: React.ReactNode;
  // False hides the name box; a name then shows as a chip.
  showName?: boolean;
  // Across keys. Values of one key always match either-or.
  match?: MetaMatch;
  onMatchChange?: (match: MetaMatch) => void;
};

export default function SearchBar({
  nameSearch = '',
  onNameChange,
  metaFilters = [],
  onMetaFiltersChange,
  metaKeys = [],
  placeholder = 'Search by name...',
  envSelect,
  showName = true,
  match = 'all',
  onMatchChange
}: Props) {
  const portal = usePageChrome() === 'portal';
  const w = useTraceWord();
  const [nameInput, setNameInput] = useState(nameSearch);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [valueInput, setValueInput] = useState('');
  const [keySearch, setKeySearch] = useState('');
  const [activeKey, setActiveKey] = useState(0);
  const filterLimitId = useId();
  const groups = groupMetaFilters(metaFilters);
  const atLimit = countMetaFilters(metaFilters) >= MAX_META_FILTERS;
  const nameChip = !showName && !!nameSearch && !!onNameChange;

  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const filterRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dropdownOpenRef = useRef(false);
  const valueRef = useRef<HTMLInputElement>(null);
  const keyListRef = useRef<HTMLDivElement>(null);

  // Sync when nameSearch changes from outside (e.g. a URL write), or an
  // active filter would show an empty box with no clear button.
  const [syncedNameSearch, setSyncedNameSearch] = useState(nameSearch);
  if (nameSearch !== syncedNameSearch) {
    setSyncedNameSearch(nameSearch);
    setNameInput(nameSearch);
  }

  useEffect(() => {
    return () => clearTimeout(debounceRef.current);
  }, []);

  useEffect(() => {
    dropdownOpenRef.current = dropdownOpen;
  }, [dropdownOpen]);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (!dropdownOpenRef.current) {
        return;
      }
      if (panelRef.current && panelRef.current.contains(e.target as Node)) {
        return;
      }
      closeDropdown();
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  function closeDropdown() {
    setDropdownOpen(false);
    setSelectedKey(null);
    setValueInput('');
    setKeySearch('');
    setActiveKey(0);
  }

  function handleNameChange(v: string) {
    setNameInput(v);
    clearTimeout(debounceRef.current);
    if (v.trim() === '') {
      onNameChange?.('');
    } else {
      debounceRef.current = setTimeout(() => onNameChange?.(v.trim()), 300);
    }
  }

  function clearName() {
    setNameInput('');
    onNameChange?.('');
  }

  function selectKey(key: string) {
    setSelectedKey(key);
    setKeySearch('');
    setActiveKey(0);
  }

  function handleKeySearchChange(v: string) {
    setKeySearch(v);
    setActiveKey(0);
  }

  function commitFilter() {
    if (!selectedKey || !valueInput.trim() || !onMetaFiltersChange || atLimit) {
      return;
    }
    const isDupe = metaFilters.some(
      (f) => f.key === selectedKey && f.value === valueInput.trim()
    );
    if (!isDupe) {
      onMetaFiltersChange([
        ...metaFilters,
        { key: selectedKey, value: valueInput.trim() }
      ]);
    }
    closeDropdown();
  }

  function removeFilter(key: string, value: string) {
    onMetaFiltersChange?.(
      metaFilters.filter((f) => f.key !== key || f.value !== value)
    );
  }

  function handleValueKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      commitFilter();
    } else if (e.key === 'Escape') {
      closeDropdown();
    } else if (e.key === 'Backspace' && valueInput === '') {
      setSelectedKey(null);
    }
  }

  const filteredKeys = metaKeys.filter(
    (k) => !keySearch || k.toLowerCase().includes(keySearch.toLowerCase())
  );

  const showKeySearch = metaKeys.length > 5;

  function moveActiveKey(to: number) {
    const next = Math.max(0, Math.min(filteredKeys.length - 1, to));
    setActiveKey(next);
    keyListRef.current
      ?.querySelector(`[data-index="${next}"]`)
      ?.scrollIntoView?.({ block: 'nearest' });
  }

  function handleKeySearchKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      moveActiveKey(activeKey + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Enter' && filteredKeys[activeKey]) {
      selectKey(filteredKeys[activeKey]);
    } else if (e.key === 'Escape') {
      closeDropdown();
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {showName && (
          <div
            className={
              portal
                ? 'relative flex min-w-48 max-w-80 flex-1 items-center gap-2 rounded-control border border-border-strong bg-bg-surface px-3 py-2 focus-within:border-accent'
                : fieldShellClassName(
                    'relative flex min-w-48 flex-1 items-center gap-2 rounded-control px-3.5 py-[7px]'
                  )
            }
          >
            <Search size={14} className="shrink-0 text-text-muted" />
            <input
              value={nameInput}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder={placeholder}
              className="flex-1 bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none"
            />
            {nameInput && (
              <button
                onClick={clearName}
                aria-label="Clear search"
                className="shrink-0 text-text-muted hover:text-text-primary transition-colors"
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}

        {(metaKeys.length > 0 || envSelect) && (
          <div className="relative flex items-center gap-1.5" ref={filterRef}>
            {metaKeys.length > 0 && (
              <button
                onMouseDown={(e) => e.stopPropagation()}
                onClick={() => setDropdownOpen(true)}
                disabled={atLimit}
                aria-describedby={atLimit ? filterLimitId : undefined}
                className={
                  portal
                    ? 'flex items-center gap-1.5 rounded-control border border-border-strong px-3 py-2 text-sm text-text-secondary transition-colors hover:bg-text-primary/[0.04] hover:text-text-primary disabled:pointer-events-none disabled:opacity-50'
                    : buttonClassName('secondary')
                }
              >
                <Plus size={14} />
                {portal ? 'Filter' : 'Add filter'}
              </button>
            )}

            {envSelect}

            {dropdownOpen && (
              <div
                ref={panelRef}
                className={`absolute top-full z-50 ${showName ? 'right-0' : 'left-0'} mt-1.5 flex max-h-80 w-64 flex-col overflow-hidden rounded-surface border border-border bg-bg-elevated shadow-lg`}
              >
                {selectedKey === null ? (
                  <>
                    {showKeySearch && (
                      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
                        <Search
                          size={13}
                          className="shrink-0 text-text-muted"
                        />
                        <input
                          value={keySearch}
                          onChange={(e) =>
                            handleKeySearchChange(e.target.value)
                          }
                          onKeyDown={handleKeySearchKeyDown}
                          placeholder="Search..."
                          aria-label="Search filter keys"
                          autoFocus
                          className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none"
                        />
                      </div>
                    )}
                    <div
                      ref={keyListRef}
                      className="flex min-h-0 flex-col overflow-y-auto p-1"
                    >
                      <p className="shrink-0 px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-text-muted">
                        Filter by
                      </p>
                      {filteredKeys.length === 0 ? (
                        <p className="px-2.5 py-1.5 text-sm text-text-muted">
                          No matching filters
                        </p>
                      ) : (
                        filteredKeys.map((key, i) => (
                          <MenuItem
                            key={key}
                            data-index={i}
                            highlighted={i === activeKey && showKeySearch}
                            onMouseEnter={() => setActiveKey(i)}
                            onClick={() => selectKey(key)}
                          >
                            {key}
                          </MenuItem>
                        ))
                      )}
                    </div>
                  </>
                ) : (
                  <div className="p-3">
                    <p className="mb-2 text-xs text-text-muted">
                      <span className="font-medium text-text-primary">
                        {selectedKey}
                      </span>{' '}
                      is
                    </p>
                    <input
                      ref={valueRef}
                      value={valueInput}
                      onChange={(e) => setValueInput(e.target.value)}
                      onKeyDown={handleValueKeyDown}
                      placeholder="Enter value..."
                      autoFocus
                      className="w-full bg-transparent text-sm text-text-primary placeholder:text-text-muted outline-none"
                    />
                    <div className="mt-3 flex items-center justify-between">
                      <button
                        onClick={() => setSelectedKey(null)}
                        className="text-xs text-text-muted hover:text-text-secondary transition-colors"
                      >
                        ← Back
                      </button>
                      <kbd className="rounded bg-bg-overlay px-1.5 py-0.5 text-xs text-text-muted">
                        Enter
                      </kbd>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {(metaFilters.length > 0 || nameChip) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {nameChip && (
            <span className="flex items-center gap-1.5 rounded-control border border-border bg-bg-elevated py-1 pl-3 pr-2 text-sm text-text-secondary">
              <span className="text-text-muted">name contains</span>
              <span className="font-medium text-text-primary">
                {nameSearch}
              </span>
              <button
                onClick={() => onNameChange!('')}
                aria-label={`Remove name: ${nameSearch}`}
                className="-ml-0.5 text-text-muted transition-colors hover:text-text-primary"
              >
                <X size={12} />
              </button>
            </span>
          )}
          {nameChip && metaFilters.length > 0 && (
            <span className="px-1 text-xs text-text-muted">and</span>
          )}
          {groups.map(({ key, values }, i) => (
            <Fragment key={key}>
              {i > 0 &&
                (onMatchChange ? (
                  <button
                    onClick={() =>
                      onMatchChange(match === 'any' ? 'all' : 'any')
                    }
                    aria-label={
                      match === 'any'
                        ? 'Matching any filter - match all instead'
                        : 'Matching all filters - match any instead'
                    }
                    title={
                      match === 'any'
                        ? `${w.Many} match any of these - switch to all of them`
                        : `${w.Many} match all of these - switch to any of them`
                    }
                    className="rounded-control px-1.5 py-0.5 text-xs font-medium text-text-muted underline decoration-dotted underline-offset-4 transition-colors hover:bg-text-primary/[0.05] hover:text-text-primary"
                  >
                    {match === 'any' ? 'or' : 'and'}
                  </button>
                ) : (
                  <span className="px-1 text-xs text-text-muted">
                    {match === 'any' ? 'or' : 'and'}
                  </span>
                ))}
              <span className="flex items-center gap-1.5 rounded-control border border-border bg-bg-elevated py-1 pl-3 pr-2 text-sm text-text-secondary">
                <span className="text-text-muted">{key}</span>
                {values.map((value, j) => (
                  <Fragment key={value}>
                    {j > 0 && (
                      <span className="text-xs text-text-muted">or</span>
                    )}
                    <span className="font-medium text-text-primary">
                      {value}
                    </span>
                    <button
                      onClick={() => removeFilter(key, value)}
                      aria-label={`Remove ${key}: ${value}`}
                      className="-ml-0.5 text-text-muted transition-colors hover:text-text-primary"
                    >
                      <X size={12} />
                    </button>
                  </Fragment>
                ))}
              </span>
            </Fragment>
          ))}
        </div>
      )}
      {atLimit && (
        <p id={filterLimitId} className="text-xs text-text-muted">
          {META_FILTER_LIMIT_NOTE} Remove one to add another.
        </p>
      )}
    </div>
  );
}
