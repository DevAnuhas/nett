'use server';
/** Money places: adding bank accounts, cards and wallets (onboarding and Settings), and their spending-money switch. */
import { refresh } from 'next/cache';
import { z } from 'zod';
import { institutionByCode } from '@nett/core/institutions.ts';
import type { InstitutionKind } from '@nett/core/institutions.ts';
import { accounts } from '@nett/server';
import type { AccountSummary, CreateAccountInput } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { uiError } from '@/lib/ui-error';

/** A listed institution of this kind (packages/core/src/institutions.ts); createAccount checks it too. */
function listed(kind: InstitutionKind) {
  return z.string().refine((code) => institutionByCode(code)?.kind === kind, `unknown ${kind}`);
}

const name = z.string().trim().min(1).max(60);
const startingBalanceMinor = z.number().int().refine(Number.isSafeInteger).optional();

const BANK_ACCOUNT = z
  .object({
    kind: z.enum(['bank', 'credit_card']),
    bankCode: listed('bank'),
    name,
    cardLast4: z
      .string()
      .regex(/^\d{4}$/u)
      .optional(),
    accountNumber: z
      .string()
      .regex(/^\d{6,20}$/u)
      .optional(),
    startingBalanceMinor,
  })
  .refine((a) => a.cardLast4 !== undefined || a.accountNumber !== undefined, 'card ending or account number');

const WALLET = z.object({
  kind: z.literal('wallet'),
  bankCode: listed('wallet'),
  name,
  currency: z.enum(['LKR', 'USD']),
  startingBalanceMinor,
});

const ACCOUNT = z.union([BANK_ACCOUNT, WALLET]);

/** What createAccount gets: a bank account or card, matched by its numbers; or a wallet. */
function createInput(a: z.infer<typeof ACCOUNT>): CreateAccountInput {
  if (a.kind === 'wallet') {
    return {
      kind: 'wallet',
      name: a.name,
      currency: a.currency,
      bankCode: a.bankCode,
      startingBalanceMinor: a.startingBalanceMinor,
    };
  }
  const aliases: NonNullable<CreateAccountInput['aliases']> = [];
  if (a.cardLast4 !== undefined) aliases.push({ kind: 'card_last4', value: a.cardLast4 });
  if (a.accountNumber !== undefined) {
    aliases.push(
      { kind: 'account_number', value: a.accountNumber },
      { kind: 'account_suffix', value: a.accountNumber.slice(-4) },
    );
  }
  return {
    kind: a.kind,
    name: a.name,
    currency: 'LKR',
    bankCode: a.bankCode,
    numberMasked: `••${(a.accountNumber ?? a.cardLast4 ?? '').slice(-4)}`,
    aliases,
    startingBalanceMinor: a.startingBalanceMinor,
  };
}

export async function createAccountAction(input: unknown): Promise<ActionResult<AccountSummary>> {
  const parsed = ACCOUNT.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const create = createInput(parsed.data);
  const result = await mutate({
    action: 'create_account',
    real: async (ctx) => accounts.createAccount(ctx, create),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return {
        ...f.sampleBankAccount,
        id: crypto.randomUUID(),
        kind: create.kind,
        name: create.name,
        bankCode: create.bankCode ?? null,
        numberMasked: create.numberMasked ?? null,
        verification: null,
      };
    },
    target: (r) => ({ type: 'account', id: r.id }),
    detail: { kind: create.kind, bankCode: create.bankCode },
  });
  if (result.ok) refresh();
  return result;
}

const SPENDING_MONEY = z.object({ accountId: z.uuid(), isSpendable: z.boolean() });

/**
 * Settings' "Counts toward Safe to spend" switch (D-129): whether a bank account or wallet is
 * spending money. updateAccount refuses any other kind and records the choice as the person's, so
 * making the account the savings destination no longer turns it off.
 */
export async function setSpendingMoneyAction(
  accountId: string,
  isSpendable: boolean,
): Promise<ActionResult<null>> {
  const parsed = SPENDING_MONEY.safeParse({ accountId, isSpendable });
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const input = parsed.data;
  const result = await mutate({
    action: 'update_account',
    real: async (ctx) => {
      await accounts.updateAccount(ctx, input.accountId, { isSpendable: input.isSpendable });
      return null;
    },
    fixture: () => null,
    target: () => ({ type: 'account', id: input.accountId }),
    detail: { isSpendable: input.isSpendable },
  });
  if (result.ok) refresh();
  return result;
}
