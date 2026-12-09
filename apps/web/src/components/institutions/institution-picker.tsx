'use client';
import { useCallback, useId, useState } from 'react';
import { Label } from '@/components/ui/label';
import type { InstitutionOption } from '@/lib/institutions/filter';
import type { AccountKindChoice } from '@/lib/onboarding/account-input';
import { InstitutionTile } from './institution-tile';
import { PICKER_COPY } from './picker-copy';
import { ChoicePopup } from '@/components/nett/choice/choice-popup';
import { ChoicePopupContent } from '@/components/nett/choice/choice-popup-content';
import { ChoiceTrigger } from '@/components/nett/choice/choice-trigger';
import { InstitutionList } from './institution-list';

interface InstitutionPickerProps {
  /** The kind of place being added: a bank account, a credit card or a wallet. */
  kind: AccountKindChoice;
  options: readonly InstitutionOption[];
  /** The form field the chosen code is submitted as. */
  name: string;
  defaultValue?: string | null;
}

/**
 * Choose a bank (accounts), a bank or card network (cards, D-130) or a wallet provider. The trigger
 * is [combobox] "Bank" / "Bank or card" / "Wallet" (contracts §C) and shows the chosen name; it opens a bottom sheet on phones and a popover
 * from 768 px, both a search field over the list. The code goes to the form as a hidden field.
 */
export function InstitutionPicker({ kind, options, name, defaultValue = null }: InstitutionPickerProps) {
  const copy = PICKER_COPY[kind];
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<string | null>(defaultValue);
  const chosen = options.find((o) => o.code === code) ?? null;
  const handleChoose = useCallback((next: string) => {
    setCode(next);
    setOpen(false);
  }, []);

  return (
    <div className="flex flex-col gap-2">
      <Label id={labelId}>{copy.label}</Label>
      <ChoicePopup open={open} onOpenChange={setOpen} title={copy.choose}>
        <ChoiceTrigger labelId={labelId} open={open}>
          {chosen === null ? (
            <span className="flex-1 text-subtle">{copy.choose}</span>
          ) : (
            <>
              <InstitutionTile institution={chosen} />
              <span className="min-w-0 flex-1 font-medium break-words">{chosen.name}</span>
            </>
          )}
        </ChoiceTrigger>
        <ChoicePopupContent>
          <InstitutionList kind={kind} options={options} selectedCode={code} onChoose={handleChoose} />
        </ChoicePopupContent>
      </ChoicePopup>
      <input type="hidden" name={name} value={code ?? ''} />
    </div>
  );
}
