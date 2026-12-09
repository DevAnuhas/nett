/** Owner: engine builder. Statement import + reconciliation. ARCHITECTURE.md §5.2 */
import { planImport, rowFingerprints, sha256Hex } from '@nett/core/reconcile/index.ts';
import type { ImportCounts } from '@nett/core/reconcile/index.ts';
import type { Ctx } from './db.ts';
import type { ImportResult, ImportStatementInput, ImportStatusView } from './contracts.ts';
import { applyPlan, ClosingMismatchError, holdOverlappingFeedImport } from './engine/import-apply.ts';
import {
  heldReasonOf,
  IMPORT_COLUMNS,
  loadAccountStatus,
  resultFromRow,
  selfCheckResult,
  summaryOf,
} from './engine/import-result.ts';
import type { ImportDbRow } from './engine/import-result.ts';
import { loadImportInput, trackedPart } from './engine/import-load.ts';
import {
  assertFileSize,
  finish,
  insertImport,
  setOriginalStatus,
  storeOriginal,
} from './engine/import-store.ts';
import { detectStatement } from './engine/parsers.ts';
import { currencyOf, loadPlaces, loadProfile, lockPlace } from './engine/places.ts';
import { accountRefLabel, routeStatement } from './engine/routing.ts';

/** Stores the original, self-checks, matches, creates, pairs, splits fees, checks the closing balance.
 *  All-or-nothing: a held import writes the original + a 'held' statement_imports row only. */
export async function importStatement(ctx: Ctx, input: ImportStatementInput): Promise<ImportResult> {
  assertFileSize(input.bytes);
  const fingerprint = await sha256Hex(input.bytes);
  const { originalId, duplicateOf } = await storeOriginal(ctx, input, fingerprint);
  if (duplicateOf) {
    return {
      ...resultFromRow(duplicateOf),
      importId: null,
      status: 'duplicate_file',
      previousImportId: duplicateOf.id,
      createdAt: ctx.now.toISOString(),
    };
  }
  const failed = async (bankCode: string, message: string): Promise<ImportResult> => {
    await setOriginalStatus(ctx, originalId, 'failed', { parser: bankCode, error: message });
    const id = await insertImport(ctx, {
      originalId,
      accountId: null,
      bankCode,
      format: 'unknown',
      statement: null,
      status: 'failed',
      selfCheck: null,
      ledgerClosing: null,
      difference: null,
      heldReason: { kind: 'unsupported', message },
      summary: null,
    });
    return finish(ctx, id);
  };
  const parser = detectStatement(input.fileName, input.bytes);
  if (!parser) return failed('unknown', 'This file is not a statement Nett can read yet.');
  const parsed = parser.parseStatement(input.fileName, input.bytes);
  if (!parsed.ok) {
    return failed(parser.bankCode, `Could not read the ${parser.displayName} statement: ${parsed.error}`);
  }
  const file = parsed.statement;
  await setOriginalStatus(ctx, originalId, 'parsed', {
    parser: parser.bankCode,
    version: parser.parserVersion,
    format: file.format,
    rows: file.rows.length,
  });

  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const place = await routeStatement(ctx, places, input, file);
  const tracked = trackedPart(file, profile.trackFrom);
  const statement = tracked.kind === 'before_start' ? file : tracked.statement;
  const beforeStart = tracked.kind === 'all' ? 0 : tracked.before;
  const base = { originalId, bankCode: parser.bankCode, format: statement.format, statement };
  if (!place) {
    const id = await insertImport(ctx, {
      ...base,
      accountId: null,
      status: 'held',
      selfCheck: null,
      ledgerClosing: null,
      difference: null,
      summary: null,
      heldReason: {
        kind: 'unknown_account',
        message: `No account matches ${accountRefLabel(statement)}. Add it, then import again.`,
        accountRef: statement.account.value,
      },
    });
    return finish(ctx, id);
  }
  if (tracked.kind === 'before_start') {
    const trackFrom = profile.trackFrom ?? file.periodEnd;
    const id = await insertImport(ctx, {
      ...base,
      accountId: place.id,
      status: 'held',
      selfCheck: null,
      ledgerClosing: null,
      difference: null,
      summary: null,
      heldReason: {
        kind: 'before_track_from',
        message: `This statement ends on ${file.periodEnd}, before Nett starts counting (${trackFrom}). Nothing was imported.`,
        trackFrom,
        lastRowDate: file.periodEnd,
      },
    });
    return finish(ctx, id);
  }
  // One import per place at a time. The plan is computed from the place's cleared total, its
  // pending estimates and whether it was ever reconciled; two imports that read those before either
  // commits would both plan as the first import and both write an opening plug (double-counting
  // the verified balance), while each passes its own closing check. Held until commit; every
  // statement after it sees the previous import's committed lines (READ COMMITTED).
  await lockPlace(ctx, 'import', place.id);
  const fingerprints = await rowFingerprints(place.id, statement.rows);
  const loaded = await loadImportInput(ctx, { places, profile, place, parser, statement, fingerprints });
  const plan = planImport(loaded.input);
  const currency = currencyOf(place);
  if (plan.status === 'held') {
    const held = heldReasonOf(plan.hold, currency);
    const id = await insertImport(ctx, {
      ...base,
      accountId: place.id,
      status: 'held',
      selfCheck: selfCheckResult(plan.selfCheck, currency),
      ledgerClosing: held.ledgerClosing,
      difference: held.difference,
      heldReason: held.reason,
      summary: summaryOf(plan.counts, beforeStart),
    });
    return finish(ctx, id);
  }
  const feedHold = await holdOverlappingFeedImport(ctx, {
    originalId,
    bankCode: parser.bankCode,
    input: loaded.input,
    plan,
  });
  if (feedHold !== null) return feedHold;
  try {
    const applied = await applyPlan(ctx, {
      places,
      place,
      statement,
      plan,
      originalId,
      parserCode: parser.bankCode,
      newWallets: loaded.newWallets,
      beforeStart,
    });
    const result = await finish(ctx, applied.importId);
    return applied.questions === plan.counts.questionsRaised
      ? result
      : { ...result, summary: result.summary && { ...result.summary, questionsRaised: applied.questions } };
  } catch (error) {
    if (!(error instanceof ClosingMismatchError)) throw error;
    const counts: ImportCounts = plan.counts;
    const id = await insertImport(ctx, {
      ...base,
      accountId: place.id,
      status: 'held',
      selfCheck: selfCheckResult(plan.selfCheck, currency),
      ledgerClosing: error.ledgerClosing,
      difference: statement.closing - error.ledgerClosing,
      summary: summaryOf(counts, beforeStart),
      heldReason: {
        kind: 'closing_mismatch',
        message: 'After applying the statement the verified balance does not match its closing balance.',
        statementClosing: { minor: statement.closing, currency },
        ledgerClosing: { minor: error.ledgerClosing, currency },
        difference: { minor: statement.closing - error.ledgerClosing, currency },
        suspects: error.suspects,
      },
    });
    return finish(ctx, id);
  }
}

export async function getImport(ctx: Ctx, importId: string): Promise<ImportResult> {
  return finish(ctx, importId);
}

export async function getImportStatus(ctx: Ctx, opts?: { limit?: number }): Promise<ImportStatusView> {
  const limit = Math.min(Math.max(opts?.limit ?? 10, 1), 50);
  const rows = await ctx.tx.unsafe<ImportDbRow[]>(
    `select ${IMPORT_COLUMNS} from nett.statement_imports i left join nett.accounts a on a.id = i.account_id
     order by i.created_at desc, i.id limit $1`,
    [limit],
  );
  const [accounts, profile] = await Promise.all([loadAccountStatus(ctx), loadProfile(ctx)]);
  return {
    trackFrom: profile.trackFrom,
    imports: rows.map((r) => resultFromRow(r)),
    accounts,
  };
}
