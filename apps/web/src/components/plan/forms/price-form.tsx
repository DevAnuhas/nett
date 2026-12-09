'use client';
import { useCallback, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { scaledField } from '@/lib/plan/decimal';
import { useSetPlan } from '@/lib/plan/use-set-plan';
import { describedBy } from '@/lib/aria';

/** Today's unit price for a money-market fund (prices are not published by any free API). */
export function PriceForm({ holdingId, today }: { holdingId: string; today: string }) {
  const { save, pending } = useSetPlan();
  const [text, setText] = useState('');
  const { value: micro, refusal } = scaledField(text, 6);
  const handleText = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setText(event.currentTarget.value);
  }, []);
  const handleSave = useCallback(() => {
    if (micro !== null && micro > 0) {
      save(
        { section: 'holding_price', holdingId, priceMicro: micro, asOf: today, source: 'manual' },
        'Price saved',
      );
    }
  }, [holdingId, micro, save, today]);
  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <Field data-invalid={text !== '' && micro === null}>
        <FieldLabel htmlFor="unit-price">Price per unit, in rupees</FieldLabel>
        <Input
          id="unit-price"
          value={text}
          onChange={handleText}
          inputMode="decimal"
          placeholder="35.4554"
          aria-invalid={text !== '' && micro === null}
          aria-describedby={describedBy(refusal !== null && 'unit-price-error', 'unit-price-hint')}
          className="nett-amount"
        />
        {refusal === null ? null : <FieldError id="unit-price-error">{refusal}</FieldError>}
        <FieldDescription id="unit-price-hint">
          Up to six decimals, as the fund publishes it. Your agent can also set this for you.
        </FieldDescription>
      </Field>
      <Button type="submit" size="lg" disabled={pending || micro === null || micro === 0} aria-busy={pending}>
        Save price
      </Button>
    </form>
  );
}
