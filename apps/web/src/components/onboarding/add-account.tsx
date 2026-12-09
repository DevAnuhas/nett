'use client';
import { Plus } from 'lucide-react';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { ChoiceToggle } from '@/components/plan/forms/choice-toggle';
import { Button } from '@/components/ui/button';
import { createAccountAction } from '@/lib/actions/accounts';
import { accountInput } from '@/lib/onboarding/account-input';
import type { InstitutionOption } from '@/lib/institutions/filter';
import type { AccountKindChoice } from '@/lib/onboarding/account-input';
import { AccountFields } from './account-fields';
import { useFormSubmit } from '@/lib/use-form-submit';

const KINDS = [
  { value: 'bank', label: 'Bank account' },
  { value: 'credit_card', label: 'Credit card' },
  { value: 'wallet', label: 'Wallet' },
] as const;

interface AddAccountProps {
  /** Each kind of place's choices (institutionChoices). */
  institutions: Readonly<Record<AccountKindChoice, readonly InstitutionOption[]>>;
}

/**
 * A bank account or credit card, matched to SMS by card ending and to statements by number; or a
 * wallet (Genie, FriMi, PayPal) in rupees or dollars. The bank or wallet comes from the picker.
 */
export function AddAccount({ institutions }: AddAccountProps) {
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
      <AccountFields kind={kind} institutions={institutions} />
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
