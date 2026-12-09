'use client';
import { useCallback, useState } from 'react';
import type { PlanView } from '@nett/server/contracts.ts';
import { AmountField } from '@/components/nett/amount-field';
import { Select } from '@/components/nett/select';
import { SwitchField } from '@/components/nett/switch-field';
import { Button } from '@/components/ui/button';
import {
  EXPECTED_DAY_OPTIONS,
  expectedDayValue,
  incomeFields,
  incomeInput,
  incomeSaveLabel,
  parseExpectedDay,
  payerProblem,
} from '@/lib/plan/edit';
import { useSetPlan } from '@/lib/plan/use-set-plan';
import { PatternField } from './pattern-field';
import { PlanNameField } from './plan-name-field';

type Income = PlanView['incomeProfiles'][number];

/**
 * An income source's payday profile, added or edited (the iPhone app's Income sheet): a salary
 * starts a pay cycle when it lands; the payer and the expected amount and day help Nett know it.
 */
export function IncomeForm({ income = null }: { income?: Income | null }) {
  const { save, pending } = useSetPlan();
  const [fields, setFields] = useState(() => incomeFields(income));
  const input = incomeInput(fields, income);
  const payer = payerProblem(fields.payer);

  const handleName = useCallback((name: string) => {
    setFields((f) => ({ ...f, name }));
  }, []);
  const handleSalary = useCallback((isSalary: boolean) => {
    setFields((f) => ({ ...f, isSalary }));
  }, []);
  const handlePayer = useCallback((payerText: string) => {
    setFields((f) => ({ ...f, payer: payerText }));
  }, []);
  const handleExpected = useCallback((expectedMinor: number | null) => {
    setFields((f) => ({ ...f, expectedMinor }));
  }, []);
  const handleDay = useCallback((value: string) => {
    setFields((f) => ({ ...f, expectedDay: parseExpectedDay(value) }));
  }, []);
  const handleSave = useCallback(() => {
    if (input !== null) save(input, `Saved ${fields.name.trim()}`);
  }, [fields.name, input, save]);

  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <PlanNameField
        id="income-name"
        label="Name"
        value={fields.name}
        placeholder="Salary"
        onChange={handleName}
      />
      <SwitchField
        label="Salary"
        hint="A salary starts a pay cycle when it lands."
        checked={fields.isSalary}
        onCheckedChange={handleSalary}
      />
      <PatternField
        id="income-payer"
        label="Payer on the statement"
        value={fields.payer}
        placeholder="SAMPLE EMPLOYER"
        hint="Optional. Part of the statement description, so Nett knows it when it lands."
        problem={payer}
        onChange={handlePayer}
      />
      <AmountField
        label="Expected amount"
        placeholder="Varies"
        defaultMinor={fields.expectedMinor}
        onValueChange={handleExpected}
      />
      <Select
        label="Expected day"
        options={EXPECTED_DAY_OPTIONS}
        value={expectedDayValue(fields.expectedDay)}
        onValueChange={handleDay}
      />
      <Button type="submit" size="lg" wrap disabled={pending || input === null} aria-busy={pending}>
        {incomeSaveLabel(fields.name, income !== null)}
      </Button>
    </form>
  );
}
