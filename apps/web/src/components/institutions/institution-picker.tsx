'use client';
import { ChevronDown } from 'lucide-react';
import { useCallback, useId, useState } from 'react';
import type { InstitutionKind } from '@nett/core/institutions.ts';
import { Label } from '@/components/ui/label';
import type { InstitutionOption } from '@/lib/institutions/filter';
import { useHydrated } from '@/lib/use-hydrated';
import { InstitutionTile } from './institution-tile';
import { PICKER_COPY } from './picker-copy';
import { PickerPopup } from './picker-popup';

interface InstitutionPickerProps {
  kind: InstitutionKind;
  options: readonly InstitutionOption[];
  /** The form field the chosen code is submitted as. */
  name: string;
  defaultValue?: string | null;
}

/**
 * Choose a bank (accounts and cards) or a wallet provider. The trigger is [combobox] "Bank" /
 * "Wallet" (contracts §C) and shows the chosen name; it opens a bottom sheet on phones and a popover
 * from 768 px, both a search field over the list. The code goes to the form as a hidden field.
 */
export function InstitutionPicker({ kind, options, name, defaultValue = null }: InstitutionPickerProps) {
  const copy = PICKER_COPY[kind];
  const labelId = useId();
  const hydrated = useHydrated();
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
      <PickerPopup
        open={open}
        onOpenChange={setOpen}
        kind={kind}
        options={options}
        selectedCode={code}
        onChoose={handleChoose}
      >
        <button
          type="button"
          // A select-only combobox (ARIA 1.2) opening a search dialog: contracts §C names it [combobox].
          // aria-controls is set by the Radix trigger it renders into (institution-picker.test checks it).
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role, jsx-a11y/role-has-required-aria-props -- see above
          role="combobox"
          aria-labelledby={labelId}
          aria-expanded={open}
          disabled={!hydrated}
          aria-busy={!hydrated}
          className="flex min-h-14 w-full items-center gap-3 rounded-md border border-input bg-card px-3 py-2 text-left text-base text-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
        >
          {chosen === null ? (
            <span className="flex-1 text-subtle">{copy.choose}</span>
          ) : (
            <>
              <InstitutionTile institution={chosen} />
              <span className="min-w-0 flex-1 font-medium break-words">{chosen.name}</span>
            </>
          )}
          <ChevronDown aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        </button>
      </PickerPopup>
      <input type="hidden" name={name} value={code ?? ''} />
    </div>
  );
}
