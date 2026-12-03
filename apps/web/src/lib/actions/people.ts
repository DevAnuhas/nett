'use server';
/** Settle up with a person, and add people (with a payee alias so their transfers settle, D-025). */
import { refresh } from 'next/cache';
import { z } from 'zod';
import { inputSchemas } from '@nett/mcp/schemas.ts';
import { accounts, entries } from '@nett/server';
import type { AccountSummary, TransactionDetail } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { uiError } from '@/lib/ui-error';

export async function settlePersonAction(input: unknown): Promise<ActionResult<TransactionDetail>> {
  const parsed = inputSchemas.settle_person.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'settle_person',
    real: async (ctx) => entries.settlePerson(ctx, parsed.data),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return f.fixtureDetail(f.transactions[3]?.id ?? '');
    },
    target: (r) => ({ type: 'transaction', id: r.id }),
  });
  if (result.ok) refresh();
  return result;
}

const PERSON = z.object({
  name: z.string().trim().min(1).max(80),
  payeePattern: z.string().trim().max(80).optional(),
});

export async function addPersonAction(input: unknown): Promise<ActionResult<AccountSummary>> {
  const parsed = PERSON.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const { name, payeePattern } = parsed.data;
  const aliases =
    payeePattern === undefined || payeePattern === ''
      ? []
      : [{ kind: 'payee_pattern' as const, value: payeePattern.toUpperCase() }];
  const result = await mutate({
    action: 'add_person',
    real: async (ctx) => accounts.createAccount(ctx, { kind: 'person', name, aliases }),
    fixture: () => ({
      id: crypto.randomUUID(),
      kind: 'person' as const,
      name,
      currency: null,
      bankCode: null,
      numberMasked: null,
      systemRole: null,
      isSpendable: false,
      icon: null,
      archived: false,
      balances: [],
      verification: null,
      lastCountedOn: null,
      valueAsOf: null,
    }),
    target: (r) => ({ type: 'account', id: r.id }),
  });
  if (result.ok) refresh();
  return result;
}
