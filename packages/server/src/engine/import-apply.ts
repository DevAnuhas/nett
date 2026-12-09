/** Applying a reconciled plan inside a savepoint, with the SQL closing re-check (§5.2 step 12). */
import type { ReconciledPlan } from '@nett/core/reconcile/index.ts';
import type { ParsedStatement } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { afterPosted } from './hooks.ts';
import { selfCheckResult, summaryOf } from './import-result.ts';
import { insertImport } from './import-store.ts';
import { writeImportPlan } from './import-write.ts';
import { currencyOf } from './places.ts';
import type { PlaceRow, Places } from './places.ts';
import { toDate, toMinor } from './rows.ts';

export { holdOverlappingFeedImport } from './feed-import.ts';

/** The cleared balance after writing did not equal the closing balance: the savepoint is rolled back. */
export class ClosingMismatchError extends Error {
  readonly ledgerClosing: number;
  readonly suspects: string[];
  constructor(ledgerClosing: number, suspects: string[]) {
    super('closing mismatch');
    this.name = 'ClosingMismatchError';
    this.ledgerClosing = ledgerClosing;
    this.suspects = suspects;
  }
}

/** Writes the plan in a savepoint and re-checks the cleared balance in SQL before keeping it (§5.2 step 12). */
export async function applyPlan(
  ctx: Ctx,
  args: {
    places: Places;
    place: PlaceRow;
    statement: ParsedStatement;
    plan: ReconciledPlan;
    originalId: string;
    parserCode: string;
    newWallets: { id: string; name: string; currency: string }[];
    /** Rows before the first day Nett counts, left out (statementFrom). */
    beforeStart: number;
  },
): Promise<{ importId: string; touched: string[]; questions: number }> {
  const { place, statement, plan } = args;
  const currency = currencyOf(place);
  const importId = crypto.randomUUID();
  return ctx.tx.savepoint(async (sp) => {
    const sctx: Ctx = { ...ctx, tx: sp };
    await insertImport(
      sctx,
      {
        originalId: args.originalId,
        accountId: place.id,
        bankCode: args.parserCode,
        format: statement.format,
        statement,
        status: 'reconciled',
        selfCheck: selfCheckResult(plan.selfCheck, currency),
        ledgerClosing: statement.closing,
        difference: 0,
        heldReason: null,
        summary: summaryOf(plan.counts, args.beforeStart),
      },
      importId,
    );
    const written = await writeImportPlan(sctx, {
      places: args.places,
      place,
      currency,
      statement,
      plan,
      importId,
      newWallets: args.newWallets,
    });
    const [check] = await sp<{ cleared: unknown }[]>`
      select coalesce(sum(cleared_minor), 0)::bigint as cleared from nett.account_balances
      where account_id = ${place.id} and currency = ${currency}`;
    const cleared = toMinor(check?.cleared ?? 0);
    if (cleared !== statement.closing) {
      const suspects = await sp<
        { seq: number; txn_date: Date; description: string; amount_minor: unknown }[]
      >`
        select sr.seq, sr.txn_date, sr.description, sr.amount_minor
        from nett.statement_rows sr left join nett.ledger_lines l on l.statement_row_id = sr.id
        where sr.import_id = ${importId} and (l.id is null or l.amount_minor <> sr.amount_minor)
        order by sr.seq`;
      throw new ClosingMismatchError(
        cleared,
        suspects.map(
          (s) => `Row ${s.seq + 1} (${toDate(s.txn_date)}, ${s.description}, ${toMinor(s.amount_minor)})`,
        ),
      );
    }
    await afterPosted(sctx, written.touched);
    return { importId, touched: written.touched, questions: written.questionIds.length };
  });
}
