'use client';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, ReactNode } from 'react';
import { moveActive } from '@/lib/choice/active';
import { ChoiceRow } from './choice-row';

export interface ChoiceSearch<T> {
  /** The search field's accessible name and placeholder ("Search banks"). */
  label: string;
  match: (items: readonly T[], query: string) => T[];
  /** Said when nothing matches. */
  none: (query: string) => string;
}

export interface ChoiceListProps<T> {
  items: readonly T[];
  keyOf: (item: T) => string;
  /** Each [option]'s accessible name; e2e and screen readers find rows by it. */
  nameOf: (item: T) => string;
  selectedKey: string | null;
  onChoose: (key: string) => void;
  /** The listbox's accessible name. */
  listLabel: string;
  renderItem: (item: T, selected: boolean) => ReactNode;
  /** A search field over the list; without it the list itself takes focus and keys. */
  search?: ChoiceSearch<T>;
}

/** Home and End jump to the ends of the list when there is no text field to edit. */
function listMove(current: number, key: string, count: number): number | null {
  if (count === 0) return null;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return moveActive(current, key, count);
}

/**
 * One choice from a list (UI run 6): an ARIA listbox whose active row is announced through
 * aria-activedescendant, under an optional search field. Arrows, Page keys (and Home/End without
 * search) move; Enter or Space (or a tap) chooses. Enter never submits the surrounding form.
 */
export function ChoiceList<T>({
  items,
  keyOf,
  nameOf,
  selectedKey,
  onChoose,
  listLabel,
  renderItem,
  search,
}: ChoiceListProps<T>) {
  const base = useId();
  const listId = `${base}-list`;
  const [query, setQuery] = useState('');
  const shown = useMemo(
    () => (search === undefined ? [...items] : search.match(items, query)),
    [items, query, search],
  );
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      shown.findIndex((i) => keyOf(i) === selectedKey),
    ),
  );
  const activeIndex = Math.min(active, shown.length - 1);
  const activeItem = shown[activeIndex];
  const optionId = useCallback((key: string) => `${base}-${key}`, [base]);
  const activeId = activeItem === undefined ? undefined : optionId(keyOf(activeItem));

  useEffect(() => {
    if (activeId === undefined) return;
    document.querySelector(`[id="${activeId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  const handleQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setQuery(event.target.value);
    setActive(0);
  }, []);
  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      const choose = event.key === 'Enter' || (search === undefined && event.key === ' ');
      if (choose) {
        event.preventDefault();
        if (activeItem !== undefined) onChoose(keyOf(activeItem));
        return;
      }
      const next =
        search === undefined
          ? listMove(active, event.key, shown.length)
          : moveActive(active, event.key, shown.length);
      if (next === null) return;
      event.preventDefault();
      setActive(next);
    },
    [active, activeItem, keyOf, onChoose, search, shown.length],
  );

  return (
    <div className="flex min-h-0 flex-col gap-2">
      {search === undefined ? null : (
        <input
          type="search"
          aria-label={search.label}
          placeholder={search.label}
          value={query}
          onChange={handleQuery}
          onKeyDown={handleKey}
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="h-12 w-full shrink-0 rounded-md border border-input bg-card px-3.5 text-base text-foreground placeholder:text-subtle focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:text-field"
        />
      )}
      {search !== undefined && shown.length === 0 ? (
        <output className="px-1 py-3 text-sm text-muted-foreground">{search.none(query.trim())}</output>
      ) : null}
      <div
        // A native <select> cannot hold the rows, search and sheet these pickers need.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA listbox with aria-activedescendant
        role="listbox"
        id={listId}
        aria-label={listLabel}
        // Without a search field the list itself holds focus and the keys.
        tabIndex={search === undefined ? 0 : undefined}
        aria-activedescendant={search === undefined ? activeId : undefined}
        onKeyDown={search === undefined ? handleKey : undefined}
        className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring md:max-h-80"
      >
        {shown.map((item, index) => {
          const key = keyOf(item);
          return (
            <ChoiceRow
              key={key}
              id={optionId(key)}
              itemKey={key}
              name={nameOf(item)}
              selected={key === selectedKey}
              active={index === activeIndex}
              index={index}
              onChoose={onChoose}
              onHover={setActive}
            >
              {renderItem(item, key === selectedKey)}
            </ChoiceRow>
          );
        })}
      </div>
    </div>
  );
}
