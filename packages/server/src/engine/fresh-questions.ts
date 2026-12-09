/** Fresh classify questions for existing transactions (undo of a rule, manual entries). */
import { categorizeQuestion, transferOrSpendQuestion } from '@nett/core/questions/index.ts';
import { categoryGuess, moneyInSignals } from '@nett/core/reconcile/index.ts';
import { stripVolatile } from '@nett/core/rules/index.ts';
import type { QuestionDraft } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { loadPlanContext } from './context.ts';
import type { Places, Profile } from './places.ts';
import { asked, persistQuestion } from '../questions-store.ts';
import { moneySide } from './reclassify.ts';
import type { TxnSnapshot } from './reclassify.ts';

export async function askAbout(
  ctx: Ctx,
  args: {
    places: Places;
    profile: Profile;
    txns: readonly TxnSnapshot[];
    kind: 'categorize' | 'transfer_or_spend';
    push?: boolean;
  },
): Promise<string[]> {
  if (args.txns.length === 0) return [];
  const context = await loadPlanContext(ctx, {
    places: args.places,
    profile: args.profile,
    bankCode: null,
    merchants: args.txns.flatMap((t) => (t.merchant === null ? [] : [t.merchant])),
  });
  const drafts: { draft: QuestionDraft; transactionId: string }[] = args.txns.map((txn) => {
    const side = moneySide(txn);
    const placeName = side.accountId === null ? null : (args.places.byId.get(side.accountId)?.name ?? null);
    const name = txn.merchant ?? stripVolatile(txn.description);
    const input = {
      env: context.env,
      subject: { kind: 'existing' as const, transactionId: txn.id },
      facts: {
        amount: { minor: Math.abs(side.amount), currency: side.currency },
        direction: side.amount < 0 ? ('out' as const) : ('in' as const),
        date: txn.purchaseDate,
        counterparty: name.length > 0 ? name : null,
        preposition: txn.merchant === null ? ('to' as const) : ('at' as const),
        placeName,
      },
      pool: context.pool,
      placeId: side.accountId,
      // A spending guess for spending questions; money in ranks its own (money-in.ts).
      guess:
        args.kind === 'categorize' || side.amount < 0
          ? categoryGuess({
              merchant: name.length > 0 ? name : null,
              history: txn.merchant === null ? undefined : context.classify.history.get(txn.merchant),
              pool: context.pool,
              direction: side.amount < 0 ? 'debit' : 'credit',
            })
          : null,
      ...(side.amount > 0
        ? {
            moneyIn: moneyInSignals(context, {
              description: txn.description,
              amount: side.amount,
              date: txn.purchaseDate,
              placeId: side.accountId,
            }),
          }
        : {}),
    };
    return {
      transactionId: txn.id,
      draft: args.kind === 'categorize' ? categorizeQuestion(input) : transferOrSpendQuestion(input),
    };
  });
  return asked(
    await Promise.all(
      drafts.map(async (d) =>
        persistQuestion(ctx, d.draft, { transactionId: d.transactionId, push: args.push }),
      ),
    ),
  );
}
