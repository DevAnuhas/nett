/** Answers that change setup or hand off to another module (routing, fees, savings, cash counts). */
import type { OptionAction } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { recordCount } from './cash.ts';
import { reapplyFeeSplit } from './fee-answer.ts';
import { savingsDecision } from './hooks.ts';
import { refreshStates } from './import-write.ts';
import type { Places } from './places.ts';
import { contextString, contextStrings } from './question-rows.ts';
import type { QuestionDbRow } from './question-rows.ts';
import { applySmsAnswer, isAccountRef, linkRoute } from './route-answer.ts';

export interface ApplyResult {
  transactionId: string | null;
}

type SetupAction = Extract<
  OptionAction,
  {
    type:
      | 'route_account'
      | 'new_account'
      | 'fee_split'
      | 'no_fee'
      | 'accept_statement_amount'
      | 'confirm_savings'
      | 'skip_savings'
      | 'cash_count'
      | 'sms_out'
      | 'sms_in'
      | 'sms_dismiss';
  }
>;

/** Answers that change setup or hand off to another module (routing, fees, savings, cash counts). */
export async function applySetupAction(
  ctx: Ctx,
  places: Places,
  q: QuestionDbRow,
  answer: { action: SetupAction; cashCountedMinor?: number; confirmNotDuplicate?: boolean },
): Promise<ApplyResult> {
  const { action } = answer;
  switch (action.type) {
    case 'route_account':
    case 'new_account': {
      const { ref } = q.context;
      const bankCode = contextString(q.context, 'bankCode');
      if (!isAccountRef(ref) || bankCode === null) {
        throw new NettError('invalid_input', 'this question has no account to route');
      }
      await linkRoute(ctx, places, {
        action,
        ref,
        bankCode,
        originalIds: contextStrings(q.context, 'originalIds'),
      });
      return { transactionId: null };
    }
    case 'sms_out':
    case 'sms_in':
    case 'sms_dismiss': {
      return applySmsAnswer(ctx, q, action);
    }
    case 'fee_split':
    case 'no_fee': {
      await reapplyFeeSplit(ctx, places, q, action);
      return { transactionId: q.transaction_id };
    }
    case 'accept_statement_amount': {
      if (q.transaction_id !== null) {
        await ctx.tx`
          update nett.transactions set review_reason = null, state = 'estimated'
          where id = ${q.transaction_id} and review_reason = 'amount_mismatch'`;
        await refreshStates(ctx, [q.transaction_id]);
      }
      return { transactionId: q.transaction_id };
    }
    case 'confirm_savings':
    case 'skip_savings': {
      const cycleId = contextString(q.context, 'cycleId');
      if (cycleId === null) throw new NettError('invalid_input', 'this question has no pay cycle');
      return savingsDecision(ctx, {
        cycleId,
        decision: action.type === 'confirm_savings' ? 'confirm' : 'skip',
        ...(action.type === 'confirm_savings'
          ? { amountMinor: action.amountMinor, confirmNotDuplicate: answer.confirmNotDuplicate === true }
          : {}),
      });
    }
    case 'cash_count': {
      if (answer.cashCountedMinor === undefined) {
        throw new NettError('invalid_input', 'how much cash did you count?');
      }
      const accountId = contextString(q.context, 'accountId');
      const count = await recordCount(ctx, places, {
        countedMinor: answer.cashCountedMinor,
        ...(accountId === null ? {} : { accountId }),
      });
      return { transactionId: count.transactionId };
    }
    default: {
      throw new NettError('invalid_input', 'unknown action');
    }
  }
}
