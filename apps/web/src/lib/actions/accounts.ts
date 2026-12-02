'use server';
/** Adding money places (onboarding and accounts). */
import { refresh } from 'next/cache';
import { z } from 'zod';
import { PARSERS } from '@nett/core/parsers/index.ts';
import { accounts } from '@nett/server';
import type { AccountSummary } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { uiError } from '@/lib/ui-error';

const BANK_CODES: ReadonlySet<string> = new Set(PARSERS.map((p) => p.bankCode));

const ACCOUNT = z
  .object({
    kind: z.enum(['bank', 'credit_card']),
    bankCode: z.string().refine((code) => BANK_CODES.has(code), 'unknown bank'),
    name: z.string().trim().min(1).max(60),
    cardLast4: z
      .string()
      .regex(/^\d{4}$/u)
      .optional(),
    accountNumber: z
      .string()
      .regex(/^\d{6,20}$/u)
      .optional(),
    startingBalanceMinor: z.number().int().refine(Number.isSafeInteger).optional(),
  })
  .refine((a) => a.cardLast4 !== undefined || a.accountNumber !== undefined, 'card ending or account number');

export async function createAccountAction(input: unknown): Promise<ActionResult<AccountSummary>> {
  const parsed = ACCOUNT.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const { kind, bankCode, name, cardLast4, accountNumber, startingBalanceMinor } = parsed.data;
  const aliases: { kind: 'card_last4' | 'account_number' | 'account_suffix'; value: string }[] = [];
  if (cardLast4 !== undefined) aliases.push({ kind: 'card_last4', value: cardLast4 });
  if (accountNumber !== undefined) {
    aliases.push(
      { kind: 'account_number', value: accountNumber },
      { kind: 'account_suffix', value: accountNumber.slice(-4) },
    );
  }
  const numberMasked = `••${(accountNumber ?? cardLast4 ?? '').slice(-4)}`;
  const result = await mutate({
    action: 'create_account',
    real: async (ctx) =>
      accounts.createAccount(ctx, {
        kind,
        name,
        currency: 'LKR',
        bankCode,
        numberMasked,
        aliases,
        startingBalanceMinor,
      }),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return {
        ...f.sampleBankAccount,
        id: crypto.randomUUID(),
        kind,
        name,
        bankCode,
        numberMasked,
        verification: null,
      };
    },
    target: (r) => ({ type: 'account', id: r.id }),
    detail: { kind, bankCode },
  });
  if (result.ok) refresh();
  return result;
}
