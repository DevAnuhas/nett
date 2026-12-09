'use client';
import { useMemo } from 'react';
import { ChoiceList } from '@/components/nett/choice/choice-list';
import type { ChoiceSearch } from '@/components/nett/choice/choice-list';
import { filterInstitutions } from '@/lib/institutions/filter';
import type { InstitutionOption } from '@/lib/institutions/filter';
import type { AccountKindChoice } from '@/lib/onboarding/account-input';
import { institutionName, InstitutionRow } from './institution-row';
import { PICKER_COPY } from './picker-copy';

interface InstitutionListProps {
  /** The kind of place being added: it decides the words (the options are already its own). */
  kind: AccountKindChoice;
  options: readonly InstitutionOption[];
  selectedCode: string | null;
  onChoose: (code: string) => void;
}

function codeOf(option: InstitutionOption): string {
  return option.code;
}

function renderRow(option: InstitutionOption, selected: boolean) {
  return <InstitutionRow option={option} selected={selected} />;
}

/**
 * A search field over a listbox of banks, cards or wallets (contracts §C): [searchbox] "Search
 * banks", [option] rows named by the full name only (D-130). The search still matches short codes
 * and aliases. The shared ChoiceList.
 */
export function InstitutionList({ kind, options, selectedCode, onChoose }: InstitutionListProps) {
  const copy = PICKER_COPY[kind];
  const search = useMemo<ChoiceSearch<InstitutionOption>>(
    () => ({ label: copy.search, match: filterInstitutions, none: copy.none }),
    [copy],
  );
  return (
    <ChoiceList
      items={options}
      keyOf={codeOf}
      nameOf={institutionName}
      selectedKey={selectedCode}
      onChoose={onChoose}
      listLabel={copy.list}
      renderItem={renderRow}
      search={search}
    />
  );
}
