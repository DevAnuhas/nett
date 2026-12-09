'use client';
import { useCallback, useId, useState, useTransition } from 'react';
import type { ChangeEvent, SubmitEvent } from 'react';
import { AccountSelect, onlyAccount } from '@/components/import/account-select';
import type { AccountChoice } from '@/components/import/account-select';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { bindSmsSenderAction } from '@/lib/actions/sms-senders';
import { showToast } from '@/lib/feedback/toasts';
import type { BoundSender } from '@/lib/settings/sms-senders';
import { useHydrated } from '@/lib/use-hydrated';

interface AddSmsSenderProps {
  /** The live bank accounts and cards; the only one is preselected. */
  accounts: readonly AccountChoice[];
  bindAction: typeof bindSmsSenderAction;
  /** Bound: the sender as stored, for the list. */
  onAdded: (row: BoundSender) => void;
}

/**
 * The sender as the person types it and the account it is for. The server stores it in its one
 * form and refuses in its own words (shown here): no sender it can name, a bank Nett already
 * knows, or a sender already set up for another account.
 */
export function AddSmsSender({ accounts, bindAction, onAdded }: AddSmsSenderProps) {
  const inputId = useId();
  const ready = useHydrated();
  const [sender, setSender] = useState('');
  const [accountId, setAccountId] = useState<string | null>(onlyAccount(accounts));
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const handleSender = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setSender(event.currentTarget.value);
    setProblem(null);
  }, []);
  const handleAccount = useCallback((id: string) => {
    setAccountId(id);
    setProblem(null);
  }, []);
  const handleSubmit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const account = accounts.find((a) => a.id === accountId);
      if (account === undefined) return;
      // An empty or unreadable sender goes too: the server refuses it in its own words.
      startTransition(async () => {
        const result = await bindAction({ sender, accountId: account.id });
        if (!result.ok) {
          setProblem(result.error.message);
          return;
        }
        onAdded({
          sender: result.data.sender,
          accountId: account.id,
          accountName: account.name,
          archived: false,
        });
        setSender('');
        showToast('Sender added');
      });
    },
    [accountId, accounts, bindAction, onAdded, sender],
  );
  const busy = pending || !ready;
  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <Field>
        <FieldLabel htmlFor={inputId}>Sender</FieldLabel>
        <Input
          id={inputId}
          value={sender}
          onChange={handleSender}
          maxLength={64}
          autoComplete="off"
          spellCheck={false}
        />
      </Field>
      <AccountSelect label="Account" accounts={accounts} value={accountId} onValueChange={handleAccount} />
      {problem === null ? null : (
        <p role="alert" className="text-sm font-medium text-attention">
          {problem}
        </p>
      )}
      <Button type="submit" disabled={accountId === null || busy} aria-busy={busy} className="self-start">
        Add sender
      </Button>
    </form>
  );
}
