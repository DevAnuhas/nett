/** Writing planned transactions: bulk inserts of transactions, lines and evidence (ids chosen here). */
import { assertBalanced } from '@nett/core/ledger/drafts.ts';
import type { TxnDraft } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import type { Places } from './places.ts';

export type EvidenceRole = 'sms' | 'statement_row' | 'receipt' | 'manual' | 'agent';

export interface EvidenceDraft {
  role: EvidenceRole;
  originalId?: string | null;
  statementRowId?: string | null;
}

export interface DraftToWrite {
  id: string;
  draft: TxnDraft;
  evidence: EvidenceDraft[];
  /** Opening plug: the line on this place is folded into the opening balance. */
  opening?: { placeId: string; clearedOn: string };
}

/** Statement rows written by this import: seq -> row id and transaction date. */
export interface RowRefs {
  idBySeq: ReadonlyMap<number, string>;
  dateBySeq: ReadonlyMap<number, string>;
}

const DESCRIPTION_MAX = 200;

function clip(text: string): string {
  const t = text.trim().replaceAll(/\s+/gu, ' ');
  return (t.length === 0 ? '(no description)' : t).slice(0, DESCRIPTION_MAX);
}

/** clear_state / cleared_on of a new line: cleared by its row, folded into the opening, or left to the trigger. */
function lineClear(opts: {
  rowId: string | undefined;
  isOpening: boolean;
  openingOn: string | undefined;
  rowDate: string | undefined;
}): { state: 'cleared' | 'opening' | null; on: string | null } {
  if (opts.rowId !== undefined) return { state: 'cleared', on: opts.rowDate ?? null };
  if (opts.isOpening) return { state: 'opening', on: opts.openingOn ?? null };
  return { state: null, on: null };
}

export async function insertDrafts(
  ctx: Ctx,
  places: Places,
  items: readonly DraftToWrite[],
  rows?: RowRefs,
): Promise<void> {
  if (items.length === 0) return;
  const txns = items.map(({ id, draft: d }) => {
    assertBalanced(d);
    return {
      id,
      kind: d.kind,
      state: d.state,
      source: d.source,
      purchase_date: d.purchaseDate,
      posted_date: d.postedDate ?? null,
      occurred_at: d.occurredAt ?? null,
      description: clip(d.description),
      merchant: d.merchant ?? null,
      confidence: d.confidence,
      classified_via: d.classifiedVia ?? 'unknown',
      project_id: d.projectId ?? null,
      rule_id: d.ruleId ?? null,
      original_amount_minor: d.original?.minor ?? null,
      original_currency: d.original?.currency ?? null,
      fx_rate_ppm: d.fxRatePpm ?? null,
      review_reason: d.reviewReason ?? null,
      note: d.note ?? null,
    };
  });
  await ctx.tx`insert into nett.transactions ${ctx.tx(txns)}`;
  const lines = items.flatMap(({ id, draft, opening }) =>
    draft.lines.map((l, position) => {
      const accountId = places.resolve(l.place);
      const seq = l.statementRowSeq;
      const rowId = seq === undefined ? undefined : rows?.idBySeq.get(seq);
      if (seq !== undefined && rowId === undefined) throw new Error(`no statement row for seq ${seq}`);
      const isOpening = opening !== undefined && opening.placeId === accountId;
      const clear = lineClear({
        rowId,
        isOpening,
        openingOn: opening?.clearedOn,
        rowDate: seq === undefined ? undefined : rows?.dateBySeq.get(seq),
      });
      return {
        transaction_id: id,
        account_id: accountId,
        amount_minor: l.amount,
        currency: l.currency,
        memo: l.memo ?? null,
        position,
        clear_state: clear.state,
        cleared_on: clear.on,
        statement_row_id: rowId ?? null,
      };
    }),
  );
  await ctx.tx`insert into nett.ledger_lines ${ctx.tx(lines)}`;
  await insertEvidence(
    ctx,
    items.flatMap(({ id, evidence }) => evidence.map((e) => ({ transactionId: id, ...e }))),
  );
}

export async function insertEvidence(
  ctx: Ctx,
  evidence: readonly (EvidenceDraft & { transactionId: string })[],
): Promise<void> {
  if (evidence.length === 0) return;
  const rows = evidence.map((e) => ({
    transaction_id: e.transactionId,
    role: e.role,
    original_id: e.originalId ?? null,
    statement_row_id: e.statementRowId ?? null,
  }));
  await ctx.tx`insert into nett.evidence ${ctx.tx(rows)} on conflict do nothing`;
}

export async function insertLinks(
  ctx: Ctx,
  links: readonly { kind: 'refund_of' | 'fee_of' | 'settles' | 'duplicate_of'; from: string; to: string }[],
): Promise<void> {
  const rows = links
    .filter((l) => l.from !== l.to)
    .map((l) => ({ from_transaction_id: l.from, to_transaction_id: l.to, kind: l.kind }));
  if (rows.length === 0) return;
  await ctx.tx`insert into nett.transaction_links ${ctx.tx(rows)} on conflict do nothing`;
}

/** Each application of a rule increments hit_count and sets last_hit_at (§6.3). */
export async function bumpRuleHits(ctx: Ctx, ruleIds: readonly string[]): Promise<void> {
  if (ruleIds.length === 0) return;
  await ctx.tx`
    update nett.rules r set hit_count = r.hit_count + x.n, last_hit_at = ${ctx.now}
    from (select id, count(*)::int as n from unnest(${[...ruleIds]}::uuid[]) as id group by id) x
    where r.id = x.id`;
}

export async function bumpTemplateHits(ctx: Ctx, templateIds: readonly string[]): Promise<void> {
  if (templateIds.length === 0) return;
  await ctx.tx`
    update nett.shared_bill_templates s set hit_count = s.hit_count + x.n
    from (select id, count(*)::int as n from unnest(${[...templateIds]}::uuid[]) as id group by id) x
    where s.id = x.id`;
}
