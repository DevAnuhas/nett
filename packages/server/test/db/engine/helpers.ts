/** Engine DB test helpers: places, reads of balances and questions. Every helper runs as the user (RLS). */
import { one } from '../../../src/db.ts';
import type { Ctx } from '../../../src/db.ts';
import { asUser } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

export const NOW = new Date('2026-12-02T10:00:00+05:30');

export async function placeId(ctx: Ctx, name: string): Promise<string> {
  return one(
    await ctx.tx<{ id: string }[]>`select id from nett.accounts where name = ${name}`,
    `place ${name}`,
  ).id;
}

export async function roleId(ctx: Ctx, role: string): Promise<string> {
  return one(await ctx.tx<{ id: string }[]>`select id from nett.accounts where system_role = ${role}`, role)
    .id;
}

export interface BankSpec {
  name: string;
  bankCode?: string;
  kind?: 'bank' | 'credit_card';
  currency?: string;
  aliases?: { kind: 'card_last4' | 'account_number' | 'account_suffix' | 'payee_pattern'; value: string }[];
}

export async function createBank(user: TestUser, spec: BankSpec): Promise<string> {
  return asUser(user, async (ctx) => {
    const row = one(
      await ctx.tx<{ id: string }[]>`
        insert into nett.accounts (kind, name, currency, bank_code, is_spendable)
        values (${spec.kind ?? 'bank'}, ${spec.name}, ${spec.currency ?? 'LKR'}, ${spec.bankCode ?? 'testbank'}, true)
        returning id`,
    );
    const aliases = (spec.aliases ?? []).map((a) => ({ account_id: row.id, kind: a.kind, value: a.value }));
    if (aliases.length > 0) await ctx.tx`insert into nett.account_aliases ${ctx.tx(aliases)}`;
    return row.id;
  });
}

export async function createPlace(
  user: TestUser,
  kind: 'person' | 'expense' | 'income' | 'wallet',
  name: string,
  aliases: { kind: 'payee_pattern'; value: string }[] = [],
): Promise<string> {
  return asUser(user, async (ctx) => {
    const row = one(
      await ctx.tx<{ id: string }[]>`
        insert into nett.accounts (kind, name, currency) values (${kind}, ${name}, ${kind === 'wallet' ? 'LKR' : null}) returning id`,
    );
    const rows = aliases.map((a) => ({ account_id: row.id, kind: a.kind, value: a.value }));
    if (rows.length > 0) await ctx.tx`insert into nett.account_aliases ${ctx.tx(rows)}`;
    return row.id;
  });
}

/** Current balance and cleared total of a place (per currency, LKR by default). */
export async function balanceOf(
  user: TestUser,
  accountId: string,
  currency = 'LKR',
): Promise<{ balance: number; cleared: number }> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ balance: bigint | null; cleared: bigint | null }[]>`
      select sum(balance_minor)::bigint as balance, sum(cleared_minor)::bigint as cleared
      from nett.account_balances where account_id = ${accountId} and currency = ${currency}`;
    return { balance: Number(rows[0]?.balance ?? 0), cleared: Number(rows[0]?.cleared ?? 0) };
  });
}

export interface QuestionRow {
  id: string;
  kind: string;
  status: string;
  transaction_id: string | null;
  prompt: string;
  urgent: boolean;
}

export async function questionsOf(user: TestUser, status = 'open'): Promise<QuestionRow[]> {
  return asUser(user, async (ctx) => [
    ...(await ctx.tx<QuestionRow[]>`
      select id, kind, status, transaction_id, prompt, urgent from nett.questions where status = ${status}::nett.question_status
      order by created_at, id`),
  ]);
}

export interface TxnRow {
  id: string;
  kind: string;
  state: string;
  source: string;
  description: string;
  rule_id: string | null;
  review_reason: string | null;
}

export async function transactionsOf(user: TestUser): Promise<TxnRow[]> {
  return asUser(user, async (ctx) => [
    ...(await ctx.tx<TxnRow[]>`
      select id, kind, state, source, description, rule_id, review_reason from nett.transactions order by purchase_date, created_at, id`),
  ]);
}

/** Lines of a transaction as [place name, amount] pairs, in position order. */
export async function linesOf(user: TestUser, transactionId: string): Promise<[string, number][]> {
  return asUser(user, async (ctx) => {
    const rows = await ctx.tx<{ name: string; amount_minor: bigint }[]>`
      select a.name, l.amount_minor from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
      where l.transaction_id = ${transactionId} order by l.position, l.id`;
    return rows.map((r) => [r.name, Number(r.amount_minor)]);
  });
}
