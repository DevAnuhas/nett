'use client';
import { Search } from 'lucide-react';
import { AmountField } from '@/components/nett/amount-field';
import { ThemeSwitcher } from '@/components/shell/theme-switcher';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { DesignSection } from './design-section';
import { Specimen } from './specimen';

export function FormSection() {
  return (
    <DesignSection
      id="inputs"
      title="Inputs"
      note="48 px fields with a visible edge. Amount fields bring up the decimal keypad and check the value when you leave the field."
    >
      <div className="grid max-w-3xl gap-6 md:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="dd-email">Email</FieldLabel>
          <Input id="dd-email" type="email" placeholder="you@example.com" autoComplete="email" />
          <FieldDescription>We send a sign-in link. No password.</FieldDescription>
        </Field>
        <AmountField label="Cash you have" hint="Count notes and coins." defaultText="3,180.00" />
        <Field data-invalid="true">
          <FieldLabel htmlFor="dd-invalid">Amount</FieldLabel>
          <Input id="dd-invalid" defaultValue="12,34" aria-invalid="true" inputMode="decimal" />
          <FieldError>Enter an amount like 1,250.00</FieldError>
        </Field>
        <Field>
          <FieldLabel htmlFor="dd-search">Search</FieldLabel>
          <InputGroup>
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput id="dd-search" type="search" placeholder="Merchant, note or amount" />
          </InputGroup>
        </Field>
        <Field data-disabled="true">
          <FieldLabel htmlFor="dd-disabled">Account</FieldLabel>
          <Input id="dd-disabled" defaultValue="ComBank Everyday" disabled />
        </Field>
        <Specimen label="Segmented control (Appearance)">
          <ThemeSwitcher className="w-full max-w-sm rounded-md bg-muted p-0.5" />
        </Specimen>
      </div>
    </DesignSection>
  );
}
