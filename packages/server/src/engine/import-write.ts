/** Writing a reconciled import plan (ARCHITECTURE.md §5.2 steps 7-13), inside the caller's savepoint. */
import { importMayPush } from '@nett/core/questions/index.ts';
import type { ImportCounts, PlannedQuestion, ReconciledPlan, TxnRef } from '@nett/core/reconcile/index.ts';
import { formatMoney } from '@nett/core/money.ts';
import type { ParsedStatement } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { asked, persistQuestion, closeQuestions } from '../questions-store.ts';
import { restoreHeldMessages } from './feed-holds.ts';
import { loadSnapshots, reclassify, settlePart } from './reclassify.ts';
import { loadPlaces, loadProfile } from './places.ts';
import type { PlaceRow, Places } from './places.ts';
import { bumpRuleHits, bumpTemplateHits, insertDrafts, insertEvidence, insertLinks } from './write.ts';
import type { RowRefs } from './write.ts';

export interface ImportWriteArgs {
  places: Places;
  place: PlaceRow;
  currency: string;
  statement: ParsedStatement;
  plan: ReconciledPlan;
  importId: string;
  newWallets: readonly { id: string; name: string; currency: string }[];
}

/** Transaction ids the write touched (for the planning hook) and the questions it raised. */
export interface ImportWriteResult {
  touched: string[];
  questionIds: string[];
}

async function insertRows(ctx: Ctx, args: ImportWriteArgs): Promise<RowRefs> {
  const { plan, statement, importId, place } = args;
  const idBySeq = new Map<number, string>();
  const dateBySeq = new Map<number, string>();
  const rows = plan.rows.map((r) => {
    const row = statement.rows[r.seq];
    if (!row) throw new Error(`row ${r.seq} missing`);
    const id = crypto.randomUUID();
    idBySeq.set(r.seq, id);
    dateBySeq.set(r.seq, row.txnDate);
    return {
      id,
      import_id: importId,
      account_id: place.id,
      seq: r.seq,
      txn_date: row.txnDate,
      value_date: row.valueDate,
      description: row.description.slice(0, 500),
      amount_minor: row.amount,
      balance_minor: row.balance,
      fingerprint: r.fingerprint,
      outcome: r.outcome,
    };
  });
  if (rows.length > 0) await ctx.tx`insert into nett.statement_rows ${ctx.tx(rows)}`;
  return { idBySeq, dateBySeq };
}

function rowId(refs: RowRefs, seq: number): string {
  const id = refs.idBySeq.get(seq);
  if (id === undefined) throw new Error(`no row id for seq ${seq}`);
  return id;
}

/** Sets new amounts on lines (FX / mismatch replacement), one statement. */
async function setLineAmounts(
  ctx: Ctx,
  updates: readonly { lineId: string; amount: number }[],
): Promise<void> {
  if (updates.length === 0) return;
  await ctx.tx`
    update nett.ledger_lines l set amount_minor = v.amount
    from (select unnest(${updates.map((u) => u.lineId)}::uuid[]) as id, unnest(${updates.map((u) => u.amount)}::bigint[]) as amount) v
    where l.id = v.id`;
}

/** Moves lines to the place and clears them by their statement rows, one statement. */
async function clearLines(
  ctx: Ctx,
  placeId: string,
  items: readonly { lineId: string; rowId: string; date: string }[],
): Promise<void> {
  if (items.length === 0) return;
  await ctx.tx`
    update nett.ledger_lines l
    set account_id = ${placeId}, clear_state = 'cleared', statement_row_id = v.row_id, cleared_on = v.d
    from (select unnest(${items.map((i) => i.lineId)}::uuid[]) as id, unnest(${items.map((i) => i.rowId)}::uuid[]) as row_id,
                 unnest(${items.map((i) => i.date)}::date[]) as d) v
    where l.id = v.id`;
}

/**
 * After an FX / mismatch replacement, open questions about the transaction show the posted amount
 * (their prompt was written with the estimate).
 */
async function refreshQuestionAmounts(ctx: Ctx, matches: ReconciledPlan['matches']): Promise<void> {
  const replaced = matches.flatMap((m) => {
    const line = m.lineAmounts.find((l) => l.lineId === m.lineId);
    return m.mode === 'exact' || line === undefined
      ? []
      : [{ id: m.transactionId, minor: Math.abs(line.amount) }];
  });
  if (replaced.length === 0) return;
  const open = await ctx.tx<
    {
      id: string;
      transaction_id: string;
      prompt: string;
      amount_minor: number | null;
      currency: string | null;
    }[]
  >`
    select id, transaction_id, prompt, amount_minor, currency from nett.questions
    where status = 'open' and transaction_id = any(${replaced.map((r) => r.id)}::uuid[])
      and kind in ('categorize', 'transfer_or_spend') and amount_minor is not null`;
  for (const q of open) {
    const posted = replaced.find((r) => r.id === q.transaction_id);
    if (!posted || q.currency === null || q.amount_minor === null) continue;
    const currency = q.currency.trim();
    const before = formatMoney({ minor: q.amount_minor, currency });
    const prompt = q.prompt.replace(before, formatMoney({ minor: posted.minor, currency }));
    // oxlint-disable-next-line no-await-in-loop -- a few questions per import
    await ctx.tx`update nett.questions set prompt = ${prompt}, amount_minor = ${posted.minor} where id = ${q.id}`;
  }
}

/** Step 7: amounts first (statement-backed lines are immutable once cleared), then clear. */
async function writeMatches(ctx: Ctx, args: ImportWriteArgs, refs: RowRefs): Promise<void> {
  const { matches } = args.plan;
  if (matches.length === 0) return;
  await setLineAmounts(
    ctx,
    matches.flatMap((m) => m.lineAmounts),
  );
  await clearLines(
    ctx,
    args.place.id,
    matches.map((m) => ({
      lineId: m.lineId,
      rowId: rowId(refs, m.rowSeq),
      date: refs.dateBySeq.get(m.rowSeq) ?? m.postedDate,
    })),
  );
  await ctx.tx`
    update nett.transactions t set posted_date = v.posted, fx_rate_ppm = coalesce(v.rate, t.fx_rate_ppm)
    from (select unnest(${matches.map((m) => m.transactionId)}::uuid[]) as id, unnest(${matches.map((m) => m.postedDate)}::date[]) as posted,
                 unnest(${matches.map((m) => m.fxRatePpm)}::bigint[]) as rate) v
    where t.id = v.id`;
  await insertEvidence(
    ctx,
    matches.map((m) => ({
      transactionId: m.transactionId,
      role: 'statement_row' as const,
      statementRowId: rowId(refs, m.rowSeq),
    })),
  );
  await refreshQuestionAmounts(ctx, matches);
  // A matched estimate posted after all: its never-posted question no longer applies.
  await closeQuestions(
    ctx,
    { transactionIds: matches.map((m) => m.transactionId), kinds: ['never_posted'] },
    'auto_resolved',
  );
}

/** Step (e): the clearing line becomes this place's line, cleared by the row; questions auto-resolve. */
async function writePairings(ctx: Ctx, args: ImportWriteArgs, refs: RowRefs): Promise<void> {
  const { pairings } = args.plan;
  if (pairings.length === 0) return;
  await clearLines(
    ctx,
    args.place.id,
    pairings.map((p) => ({
      lineId: p.lineId,
      rowId: rowId(refs, p.rowSeq),
      date: refs.dateBySeq.get(p.rowSeq) ?? p.postedDate,
    })),
  );
  await ctx.tx`update nett.transactions set kind = 'transfer', confidence = 95 where id = any(${pairings.map((p) => p.transactionId)}::uuid[])`;
  await insertEvidence(
    ctx,
    pairings.map((p) => ({
      transactionId: p.transactionId,
      role: 'statement_row' as const,
      statementRowId: rowId(refs, p.rowSeq),
    })),
  );
  await closeQuestions(ctx, { ids: pairings.flatMap((p) => p.resolveQuestionIds) }, 'auto_resolved');
}

/** Estimates the row's description lets the user's rules / templates / history file: file them, resolve their questions. */
/** Partial alias settlements (§5.5): person gets what they owed, the rest asks person_overpaid. */
async function writePersonCredits(
  ctx: Ctx,
  places: Places,
  matches: ReconciledPlan['matches'],
): Promise<string[]> {
  const todo = matches.flatMap((m) => (m.personCredit ? [{ id: m.transactionId, p: m.personCredit }] : []));
  if (todo.length === 0) return [];
  const snapshots = await loadSnapshots(
    ctx,
    places,
    todo.map((t) => t.id),
  );
  for (const { id, p } of todo) {
    const txn = snapshots.get(id);
    if (!txn) continue;
    // oxlint-disable-next-line no-await-in-loop -- each settlement rewrites its own lines
    await settlePart(ctx, places, txn, p);
  }
  await closeQuestions(
    ctx,
    { transactionIds: todo.map((t) => t.id), kinds: ['transfer_or_spend'] },
    'auto_resolved',
  );
  const mayPush = await pushPolicy(
    ctx,
    todo.map((t) => t.id),
  );
  await Promise.all(
    todo.map(async ({ id, p }) =>
      persistQuestion(ctx, p.question.draft, { transactionId: id, push: mayPush(id) }),
    ),
  );
  return todo.map((t) => t.id);
}

async function writeMatchClassifications(
  ctx: Ctx,
  places: Places,
  matches: ReconciledPlan['matches'],
): Promise<string[]> {
  const todo = matches.flatMap((m) =>
    m.classification ? [{ id: m.transactionId, c: m.classification }] : [],
  );
  if (todo.length === 0) return [];
  const snapshots = await loadSnapshots(
    ctx,
    places,
    todo.map((t) => t.id),
  );
  for (const { id, c } of todo) {
    const txn = snapshots.get(id);
    if (!txn) continue;
    // oxlint-disable-next-line no-await-in-loop -- each reclassification rewrites its own lines
    await reclassify(ctx, places, txn, {
      action: c.action,
      ruleId: c.ruleId,
      confidence: c.confidence,
      classifiedVia: c.classifiedVia,
      keepArchivedSplitPeople: c.templateId !== null,
    });
    if (c.projectId !== null) {
      // oxlint-disable-next-line no-await-in-loop -- see above
      await ctx.tx`update nett.transactions set project_id = ${c.projectId} where id = ${id}`;
    }
  }
  const ids = todo.map((t) => t.id);
  await closeQuestions(
    ctx,
    { transactionIds: ids, kinds: ['categorize', 'transfer_or_spend'] },
    'auto_resolved',
  );
  await bumpRuleHits(
    ctx,
    todo.flatMap((t) => t.c.appliedRuleIds),
  );
  await bumpTemplateHits(
    ctx,
    todo.flatMap((t) => (t.c.templateId === null ? [] : [t.c.templateId])),
  );
  return ids;
}

async function writeOpening(ctx: Ctx, args: ImportWriteArgs, openingTxnId: string | null): Promise<string[]> {
  const { opening } = args.plan;
  if (!opening) return [];
  if (opening.foldLineIds.length > 0) {
    await ctx.tx`
      update nett.ledger_lines set clear_state = 'opening', cleared_on = ${opening.clearedOn}
      where id = any(${opening.foldLineIds}::uuid[])`;
  }
  if (opening.voidTxnIds.length > 0) {
    await ctx.tx`
      update nett.transactions set state = 'void', void_reason = 'Replaced by the first statement'
      where id = any(${opening.voidTxnIds}::uuid[]) and state <> 'void'`;
    // A typed starting balance a feed linked may have taken a held message: give it back (D-128).
    for (const id of opening.voidTxnIds) {
      // oxlint-disable-next-line no-await-in-loop -- one restore per replaced balance, in this import
      await restoreHeldMessages(ctx, id);
    }
  }
  if (opening.plug && openingTxnId !== null) {
    await insertDrafts(ctx, args.places, [
      {
        id: openingTxnId,
        draft: opening.plug,
        evidence: [],
        opening: { placeId: args.place.id, clearedOn: opening.clearedOn },
      },
    ]);
  }
  return opening.foldTxnIds;
}

/** confirmed once no statement-backed line is pending and nothing sits on Unassigned payment. */
export async function refreshStates(ctx: Ctx, txnIds: readonly string[]): Promise<void> {
  if (txnIds.length === 0) return;
  await ctx.tx`
    update nett.transactions t set state = 'confirmed', review_reason = null
    where t.id = any(${[...new Set(txnIds)]}::uuid[])
      and t.state in ('estimated', 'needs_review')
      and coalesce(t.review_reason, '') <> 'amount_mismatch'
      and not exists (
        select 1 from nett.ledger_lines l join nett.accounts a on a.id = l.account_id
        where l.transaction_id = t.id
          and ((a.kind in ('bank', 'credit_card') and l.clear_state = 'pending') or a.system_role = 'unassigned_payment'))`;
}

/**
 * Whether a question this import raises about a transaction may push instantly: not when the
 * payment is more than 14 days before the import (history waits in the queue and the digest).
 */
async function pushPolicy(
  ctx: Ctx,
  transactionIds: readonly (string | null)[],
): Promise<(transactionId: string | null) => boolean> {
  const ids = [...new Set(transactionIds.filter((id): id is string => id !== null))];
  if (ids.length === 0) return () => true;
  const [profile, dated] = await Promise.all([
    loadProfile(ctx),
    ctx.tx<{ id: string; purchase_date: string }[]>`
      select id, purchase_date::text as purchase_date from nett.transactions where id = any(${ids}::uuid[])`,
  ]);
  const history = new Set(
    dated.filter((t) => !importMayPush(t.purchase_date, ctx.now, profile.timeZone)).map((t) => t.id),
  );
  return (transactionId) => transactionId === null || !history.has(transactionId);
}

async function writeQuestions(
  ctx: Ctx,
  items: readonly { question: PlannedQuestion; transactionId: string | null }[],
  resolve: (ref: TxnRef) => string,
): Promise<string[]> {
  const mayPush = await pushPolicy(
    ctx,
    items.map((i) => i.transactionId),
  );
  const ids = await Promise.all(
    items.map(async ({ question, transactionId }) => {
      const context = Object.fromEntries(
        Object.entries(question.contextRefs ?? {}).map(([key, ref]) => [key, resolve(ref)]),
      );
      return persistQuestion(ctx, question.draft, { transactionId, context, push: mayPush(transactionId) });
    }),
  );
  return asked(ids);
}

export async function writeImportPlan(ctx: Ctx, args: ImportWriteArgs): Promise<ImportWriteResult> {
  const { plan } = args;
  const refs = await insertRows(ctx, args);
  let { places } = args;
  if (args.newWallets.length > 0) {
    await ctx.tx`insert into nett.accounts ${ctx.tx(args.newWallets.map((w) => ({ id: w.id, kind: 'wallet', name: w.name, currency: w.currency })))}`;
    // Wallets the rows named for the first time are now places the drafts point at.
    places = await loadPlaces(ctx);
  }
  const createdIds = plan.created.map(() => crypto.randomUUID());
  const resolve = (ref: TxnRef): string => {
    if (ref.kind === 'existing') return ref.transactionId;
    const id = createdIds[ref.index];
    if (id === undefined) throw new Error(`no created transaction ${ref.index}`);
    return id;
  };
  await writeMatches(ctx, args, refs);
  const filedByRow = [
    ...(await writeMatchClassifications(ctx, places, plan.matches)),
    ...(await writePersonCredits(ctx, places, plan.matches)),
  ];
  await writePairings(ctx, args, refs);
  await insertDrafts(
    ctx,
    places,
    plan.created.map((t, i) => ({
      id: createdIds[i] ?? crypto.randomUUID(),
      draft: t.draft,
      evidence: t.rowSeq === null ? [] : [{ role: 'statement_row', statementRowId: rowId(refs, t.rowSeq) }],
    })),
    refs,
  );
  const openingTxnId = plan.opening?.plug ? crypto.randomUUID() : null;
  const folded = await writeOpening(ctx, args, openingTxnId);
  await insertLinks(
    ctx,
    plan.links.map((l) => ({ kind: l.kind, from: resolve(l.from), to: resolve(l.to) })),
  );
  if (plan.learnedRates.length > 0) {
    const rates = plan.learnedRates.map((r) => ({
      account_id: r.accountId,
      from_currency: r.from,
      to_currency: r.to,
      rate_ppm: r.ratePpm,
      source: 'statement',
      observed_on: r.observedOn,
    }));
    await ctx.tx`insert into nett.fx_rates ${ctx.tx(rates)}`;
  }
  await bumpRuleHits(
    ctx,
    plan.created.flatMap((t) => t.appliedRuleIds),
  );
  await bumpTemplateHits(
    ctx,
    plan.created.flatMap((t) => (t.templateId === null ? [] : [t.templateId])),
  );

  const touched = [
    ...plan.matches.map((m) => m.transactionId),
    ...plan.pairings.map((p) => p.transactionId),
    ...folded,
  ];
  await refreshStates(ctx, touched);
  const mismatched = plan.matches.filter((m) => m.mode === 'mismatch').map((m) => m.transactionId);
  if (mismatched.length > 0) {
    await ctx.tx`update nett.transactions set state = 'needs_review', review_reason = 'amount_mismatch' where id = any(${mismatched}::uuid[])`;
  }
  const neverPosted = plan.neverPosted.map((n) => n.transactionId);
  if (neverPosted.length > 0) {
    await ctx.tx`update nett.transactions set state = 'needs_review', review_reason = 'never_posted' where id = any(${neverPosted}::uuid[]) and state = 'estimated'`;
  }
  const questionIds = await writeQuestions(
    ctx,
    [
      ...plan.created.flatMap((t, i) =>
        t.questions.map((question) => ({ question, transactionId: createdIds[i] ?? null })),
      ),
      ...plan.matches.flatMap((m) =>
        m.question ? [{ question: m.question, transactionId: m.transactionId }] : [],
      ),
      ...plan.neverPosted.map((n) => ({ question: n.question, transactionId: n.transactionId })),
    ],
    resolve,
  );
  // A same-day export adds a newer checkpoint for that day; one identical to the latest adds nothing.
  await ctx.tx`
    insert into nett.checkpoints (account_id, as_of, balance_minor, currency, import_id)
    select ${args.place.id}, ${plan.checkpoint.asOf}, ${plan.checkpoint.balance}, ${args.currency}, ${args.importId}
    where not exists (
      select 1 from nett.latest_checkpoints
      where account_id = ${args.place.id} and as_of = ${plan.checkpoint.asOf}
        and balance_minor = ${plan.checkpoint.balance})`;
  return {
    touched: [
      ...touched,
      ...filedByRow,
      ...createdIds,
      ...(openingTxnId === null ? [] : [openingTxnId]),
      ...mismatched,
      ...neverPosted,
    ],
    questionIds,
  };
}

export function countsWith(counts: ImportCounts, questionsRaised: number): ImportCounts {
  return { ...counts, questionsRaised };
}
