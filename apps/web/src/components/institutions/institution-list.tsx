'use client';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import type { InstitutionKind } from '@nett/core/institutions.ts';
import { moveActive } from '@/lib/institutions/active';
import { filterInstitutions } from '@/lib/institutions/filter';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { InstitutionRow } from './institution-row';
import { PICKER_COPY } from './picker-copy';

interface InstitutionListProps {
  kind: InstitutionKind;
  options: readonly InstitutionOption[];
  selectedCode: string | null;
  onChoose: (code: string) => void;
}

/**
 * A search field over a listbox of banks or wallets (contracts §C): [searchbox] "Search banks",
 * [option] rows named "<full name>, <short code>, <what nett reads>". Focus stays in the field;
 * arrows move the active row (aria-activedescendant), Enter or a tap chooses.
 */
export function InstitutionList({ kind, options, selectedCode, onChoose }: InstitutionListProps) {
  const copy = PICKER_COPY[kind];
  const base = useId();
  const listId = `${base}-list`;
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterInstitutions(options, query), [options, query]);
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      shown.findIndex((o) => o.code === selectedCode),
    ),
  );
  const activeOption = shown[Math.min(active, shown.length - 1)];
  const optionId = useCallback((code: string) => `${base}-${code}`, [base]);

  useEffect(() => {
    if (activeOption === undefined) return;
    document.querySelector(`[id="${optionId(activeOption.code)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [activeOption, optionId]);

  const handleQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setQuery(event.target.value);
    setActive(0);
  }, []);
  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        // Never submits the surrounding form: Enter chooses the active row.
        event.preventDefault();
        if (activeOption !== undefined) onChoose(activeOption.code);
        return;
      }
      const next = moveActive(active, event.key, shown.length);
      if (next === null) return;
      event.preventDefault();
      setActive(next);
    },
    [active, activeOption, onChoose, shown.length],
  );

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <input
        type="search"
        aria-label={copy.search}
        placeholder={copy.search}
        value={query}
        onChange={handleQuery}
        onKeyDown={handleKey}
        aria-controls={listId}
        aria-activedescendant={activeOption === undefined ? undefined : optionId(activeOption.code)}
        aria-autocomplete="list"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-12 w-full shrink-0 rounded-md border border-input bg-card px-3.5 text-base text-foreground placeholder:text-subtle focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:text-field"
      />
      {shown.length === 0 ? (
        <output className="px-1 py-3 text-sm text-muted-foreground">{copy.none(query.trim())}</output>
      ) : null}
      <div
        // A native <select> cannot hold the tiles, badges and search the picker needs.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA listbox with aria-activedescendant
        role="listbox"
        id={listId}
        aria-label={copy.list}
        className="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 md:max-h-80"
      >
        {shown.map((o, index) => (
          <InstitutionRow
            key={o.code}
            id={optionId(o.code)}
            option={o}
            selected={o.code === selectedCode}
            active={index === Math.min(active, shown.length - 1)}
            index={index}
            onChoose={onChoose}
            onHover={setActive}
          />
        ))}
      </div>
    </div>
  );
}
