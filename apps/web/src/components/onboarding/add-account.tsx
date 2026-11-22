'use client';
import { Plus } from 'lucide-react';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { AmountField } from '@/components/nett/amount-field';
import { ChoiceToggle } from '@/components/plan/forms/choice-toggle';
import { Button } from '@/components/ui/button';
import { createAccountAction } from '@/lib/actions/accounts';
import { accountInput } from '@/lib/onboarding/account-input';
import type { AccountKindChoice } from '@/lib/onboarding/account-input';
import { AccountFields } from './account-fields';
import { useFormSubmit } from '@/lib/use-form-submit';

const KINDS = [
  { value: 'bank', label: 'Bank account' },
  { value: 'credit_card', label: 'Credit card' },
] as const;

const BALANCE_HINT: Record<AccountKindChoice, string> = {
  bank: 'Optional. What the account holds today; your first statement sets it to the cent.',
  credit_card: 'Optional. What you owe on the card today; your first statement sets it to the cent.',
};

/** A bank account or credit card, matched to SMS by card ending and to statements by number. */
export function AddAccount({ banks }: { banks: readonly { value: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<AccountKindChoice>('bank');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const handleOpen = useCallback(() => {
    setOpen(true);
  }, []);
  const handleSave = useCallback(
    (data: FormData) => {
      const parsed = accountInput(data, kind);
      if (!parsed.ok) {
        setProblem(parsed.message);
        return;
      }
      setProblem(null);
      startTransition(async () => {
        const result = await createAccountAction(parsed.input);
        if (!result.ok) {
          toast(result.error.title, { description: result.error.message });
          return;
        }
        toast(`${result.data.name} added`);
        setOpen(false);
      });
    },
    [kind],
  );

  const { onSubmit: submit, ready } = useFormSubmit(handleSave);
  if (!open) {
    return (
      <Button
        variant="outline"
        onClick={handleOpen}
        disabled={!ready}
        aria-busy={!ready}
        className="self-start"
      >
        <Plus aria-hidden="true" />
        Add account
      </Button>
    );
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <ChoiceToggle label="Type" options={KINDS} value={kind} onChange={setKind} />
      <AccountFields kind={kind} banks={banks} />
      <AmountField label="Starting balance" name="startingBalance" hint={BALANCE_HINT[kind]} />
      {problem === null ? null : (
        <p role="alert" className="text-sm font-medium text-attention">
          {problem}
        </p>
      )}
      <Button type="submit" disabled={pending || !ready} aria-busy={pending || !ready} className="self-start">
        Save account
      </Button>
    </form>
  );
}
