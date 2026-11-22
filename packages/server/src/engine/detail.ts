/** TransactionDetail: lines, evidence (SMS text, statement row, signed photo URL), links, events, rule. */
import { formatMoney } from '@nett/core/money.ts';
import { ruleSummary } from '@nett/core/rules/index.ts';
import type { Ctx } from '../db.ts';
import type { EvidenceView, TransactionDetail } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { ruleFromRow } from './context.ts';
import type { RuleDbRow } from './context.ts';
import type { Places } from './places.ts';
import { nameMap } from './rules.ts';
import { isUuid, toDate, toDateOrNull, toInstant, toInstantOrNull, toMinor, toMinorOrNull } from './rows.ts';
import { listItem, loadLineViews, TXN_COLUMNS } from './views.ts';
import type { TxnDbRow } from './views.ts';

const PHOTO_URL_SECONDS = 300;

interface EvidenceDbRow {
  id: string;
  role: EvidenceView['role'];
  created_at: unknown;
  sender: string | null;
  body: string | null;
  received_at: unknown;
  storage_path: string | null;
  mime_type: string | null;
  import_id: string | null;
  seq: number | null;
  txn_date: unknown;
  value_date: unknown;
  description: string | null;
  amount_minor: unknown;
  balance_minor: unknown;
  statement_file: string | null;
  row_currency: string | null;
}

async function evidenceOf(ctx: Ctx, id: string): Promise<EvidenceView[]> {
  const rows = await ctx.tx<EvidenceDbRow[]>`
    select e.id, e.role, e.created_at, o.sender, o.body, o.received_at, o.storage_path, o.mime_type,
           sr.import_id, sr.seq, sr.txn_date, sr.value_date, sr.description, sr.amount_minor, sr.balance_minor,
           so.file_name as statement_file, ra.currency as row_currency
    from nett.evidence e
    left join nett.originals o on o.id = e.original_id
    left join nett.statement_rows sr on sr.id = e.statement_row_id
    left join nett.accounts ra on ra.id = sr.account_id
    left join nett.statement_imports si on si.id = sr.import_id
    left join nett.originals so on so.id = si.original_id
    where e.transaction_id = ${id}
    order by e.created_at, e.id`;
  return Promise.all(
    rows.map(async (r): Promise<EvidenceView> => {
      const view: EvidenceView = { id: r.id, role: r.role, createdAt: toInstant(r.created_at) };
      if (r.body !== null) {
        view.sms = { sender: r.sender ?? '', text: r.body, receivedAt: toInstant(r.received_at) };
      }
      if (r.import_id !== null && r.seq !== null) {
        const currency = r.row_currency?.trim() ?? 'LKR';
        const balance = toMinorOrNull(r.balance_minor);
        view.statementRow = {
          importId: r.import_id,
          fileName: r.statement_file,
          seq: r.seq,
          txnDate: toDate(r.txn_date),
          valueDate: toDateOrNull(r.value_date),
          description: r.description ?? '',
          amount: { minor: toMinor(r.amount_minor), currency },
          balance: balance === null ? null : { minor: balance, currency },
        };
      }
      if (r.role === 'receipt' && r.storage_path !== null) {
        view.photo = {
          url: await ctx.blobs.signedUrl(r.storage_path, PHOTO_URL_SECONDS),
          mimeType: r.mime_type ?? 'image/jpeg',
        };
      }
      return view;
    }),
  );
}

async function linksOf(ctx: Ctx, id: string): Promise<TransactionDetail['links']> {
  const rows = await ctx.tx<
    {
      kind: TransactionDetail['links'][number]['kind'];
      from_transaction_id: string;
      other: string;
      description: string;
    }[]
  >`
    select k.kind, k.from_transaction_id, t.id as other, t.description
    from nett.transaction_links k
    join nett.transactions t on t.id = case when k.from_transaction_id = ${id} then k.to_transaction_id else k.from_transaction_id end
    where k.from_transaction_id = ${id} or k.to_transaction_id = ${id}
    order by k.created_at, k.id`;
  return rows.map((r) => ({
    kind: r.kind,
    direction: r.from_transaction_id === id ? 'to' : 'from',
    transactionId: r.other,
    description: r.description,
  }));
}

async function eventsOf(ctx: Ctx, id: string): Promise<TransactionDetail['events']> {
  const rows = await ctx.tx<
    {
      kind: 'declined' | 'cancelled';
      occurred_at: unknown;
      account_name: string | null;
      merchant: string | null;
      amount_minor: unknown;
      currency: string | null;
    }[]
  >`
    select e.kind, e.occurred_at, a.name as account_name, e.merchant, e.amount_minor, e.currency
    from nett.sms_events e left join nett.accounts a on a.id = e.account_id
    where e.linked_transaction_id = ${id} order by e.created_at, e.id`;
  return rows.map((r) => {
    const minor = toMinorOrNull(r.amount_minor);
    const amount =
      minor === null || r.currency === null
        ? ''
        : ` for ${formatMoney({ minor, currency: r.currency.trim() })}`;
    const text =
      r.kind === 'declined'
        ? `Declined at ${r.merchant ?? 'the merchant'}${amount}`
        : `Cancelled at ${r.merchant ?? 'the merchant'}`;
    return { kind: r.kind, at: toInstantOrNull(r.occurred_at), accountName: r.account_name, text };
  });
}

interface DetailDbRow extends TxnDbRow {
  rule_id: string | null;
  review_reason: string | null;
  void_reason: string | null;
  note: string | null;
  fx_rate_ppm: unknown;
  question_id: string | null;
}

export async function loadDetail(ctx: Ctx, places: Places, id: string): Promise<TransactionDetail> {
  if (!isUuid(id)) throw new NettError('not_found', 'transaction not found');
  const [row] = await ctx.tx.unsafe<DetailDbRow[]>(
    `select ${TXN_COLUMNS}, t.rule_id, t.review_reason, t.void_reason, t.note, t.fx_rate_ppm,
            (select q.id from nett.questions q where q.transaction_id = t.id and q.status = 'open'
              order by q.created_at limit 1) as question_id
     from nett.transactions t where t.id = $1`,
    [id],
  );
  if (!row) throw new NettError('not_found', 'transaction not found');
  const [lines, evidence, links, events] = await Promise.all([
    loadLineViews(ctx, places, [id]),
    evidenceOf(ctx, id),
    linksOf(ctx, id),
    eventsOf(ctx, id),
  ]);
  const lineViews = lines.get(id) ?? [];
  let rule: TransactionDetail['rule'] = null;
  if (row.rule_id !== null) {
    const [r] = await ctx.tx<RuleDbRow[]>`
      select id, account_id, match_field, match_op, pattern, direction, amount_min_minor, amount_max_minor, action, active, created_at
      from nett.rules where id = ${row.rule_id}`;
    if (r) rule = { id: r.id, summary: ruleSummary(ruleFromRow(r), await nameMap(ctx, places)) };
  }
  return {
    ...listItem(row, lineViews, places),
    lines: lineViews,
    evidence,
    links,
    events,
    rule,
    reviewReason: row.review_reason,
    voidReason: row.void_reason,
    note: row.note,
    fxRatePpm: toMinorOrNull(row.fx_rate_ppm),
    questionId: row.question_id,
  };
}
