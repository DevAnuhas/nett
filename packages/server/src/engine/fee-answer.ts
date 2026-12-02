/** fee_split / no_fee answers: learn the bank's folded-fee pattern and re-apply it. */
import type { OptionAction } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { atmFeeConvention, parserByCode } from './parsers.ts';
import type { Places } from './places.ts';
import { contextString } from './question-rows.ts';
import type { QuestionDbRow } from './question-rows.ts';
import { toMinor } from './rows.ts';

/** Stores the bank's folded-fee decision and re-applies a split to every matching ATM withdrawal. */
export async function reapplyFeeSplit(
  ctx: Ctx,
  places: Places,
  q: QuestionDbRow,
  action: Extract<OptionAction, { type: 'fee_split' | 'no_fee' }>,
): Promise<void> {
  const bankCode = contextString(q.context, 'bankCode');
  const remainder = q.context.remainderMinor;
  if (bankCode === null || typeof remainder !== 'number') {
    throw new NettError('invalid_input', 'this question has no fee pattern');
  }
  const decision = action.type === 'fee_split' ? 'split_fee' : 'no_fee';
  await ctx.tx`
    insert into nett.fee_patterns (bank_code, kind, remainder_minor, decision, source_question_id)
    values (${bankCode}, 'atm_folded', ${remainder}, ${decision}, ${q.id})
    on conflict (owner_id, bank_code, kind, remainder_minor) do update set decision = excluded.decision, source_question_id = excluded.source_question_id`;
  const convention = atmFeeConvention(parserByCode(bankCode));
  if (action.type !== 'fee_split' || !convention) return;
  const fee = action.feeMinor;
  const cash = places.role('cash_wallet').id;
  const fees = places.role('bank_fees').id;
  const candidates = await ctx.tx<{ id: string; cash_line: string; amount: unknown; currency: string }[]>`
    select t.id, c.id as cash_line, m.amount_minor as amount, m.currency
    from nett.transactions t
    join nett.ledger_lines m on m.transaction_id = t.id
    join nett.accounts ma on ma.id = m.account_id and ma.kind in ('bank', 'credit_card') and ma.bank_code = ${bankCode}
    join nett.ledger_lines c on c.transaction_id = t.id and c.account_id = ${cash}
    where t.kind = 'atm_withdrawal' and t.state <> 'void'
      and not exists (select 1 from nett.ledger_lines f where f.transaction_id = t.id and f.account_id = ${fees})`;
  const matching = candidates.filter(
    (c) => Math.abs(toMinor(c.amount)) % convention.dispenseUnitMinor === remainder,
  );
  if (matching.length === 0) return;
  await ctx.tx`
    update nett.ledger_lines set amount_minor = amount_minor - ${fee} where id = any(${matching.map((m) => m.cash_line)}::uuid[])`;
  await ctx.tx`insert into nett.ledger_lines ${ctx.tx(matching.map((m) => ({ transaction_id: m.id, account_id: fees, amount_minor: fee, currency: m.currency.trim(), position: 9 })))}`;
}
