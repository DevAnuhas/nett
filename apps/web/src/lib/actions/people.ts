'use server';
/** Settle up with a person, and add people (with a payee alias so their transfers settle, D-025). */
import { refresh } from 'next/cache';
import { z } from 'zod';
import { inputSchemas } from '@nett/mcp/schemas.ts';
import { accounts, entries } from '@nett/server';
import type { AccountSummary, TransactionDetail, UndoTicket } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { explainEntryRefusal } from '@/lib/entries/refusals';
import { FIXTURE_VERSION } from '@/lib/entries/undo';
import { uiError } from '@/lib/ui-error';

/** A settlement just recorded, and what its Undo needs. */
export interface Settled {
  detail: TransactionDetail;
  undo: UndoTicket;
}

export async function settlePersonAction(input: unknown): Promise<ActionResult<Settled>> {
  const parsed = inputSchemas.settle_person.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'settle_person',
    real: async (ctx) => {
      const detail = await entries.settlePerson(ctx, parsed.data);
      const version = await entries.entryVersion(ctx, detail.id, 'settle');
      return { detail, undo: { transactionId: detail.id, flow: 'settle' as const, version } };
    },
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      const detail = f.fixtureDetail(f.transactions[3]?.id ?? '');
      return {
        detail,
        undo: { transactionId: detail.id, flow: 'settle' as const, version: FIXTURE_VERSION },
      };
    },
    target: (r) => ({ type: 'transaction', id: r.detail.id }),
    // The iPhone app's alert title for a refused write on these screens; a likely bank feed
    // duplicate keeps the server's words, so the sheet can offer Settle anyway.
    explain: explainEntryRefusal("That didn't work"),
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
