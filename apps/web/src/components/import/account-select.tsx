'use client';
import { useMemo } from 'react';
import { Select } from '@/components/nett/select';

export interface AccountChoice {
  id: string;
  name: string;
}

/**
 * "Which account is this statement for?": the person's bank and card accounts, or, with none, where
 * to add one. Shared by learning a layout, by a file that does not name its account, and (with its
 * own label) by a bank's SMS sender in Settings.
 */
export function AccountSelect({
  accounts,
  value,
  onValueChange,
  label = 'Which account is this statement for?',
}: {
  accounts: readonly AccountChoice[];
  value: string | null;
  onValueChange: (id: string) => void;
  label?: string;
}) {
  const options = useMemo(() => accounts.map((a) => ({ value: a.id, label: a.name })), [accounts]);
  if (accounts.length === 0) {
    return <p>Add the account this statement is for in Settings, then import the file again.</p>;
  }
  return (
    <Select
      label={label}
      options={options}
      value={value}
      onValueChange={onValueChange}
      placeholder="Choose an account"
    />
  );
}

/** The only account preselected; with several, none. */
export function onlyAccount(accounts: readonly AccountChoice[]): string | null {
  return accounts.length === 1 ? (accounts[0]?.id ?? null) : null;
}
