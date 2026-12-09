/**
 * What a rule from a transaction would match on (ARCHITECTURE.md §6.3): the statement row's
 * description once the bank confirmed it (the truth names the payee), else the merchant /
 * description. An SMS-only transaction without a merchant names just the bank's channel ("DIGITAL
 * BANKING DIVISION"): no subject, a rule from it would file every credit. Nor does a bank feed
 * posting that came without a description: its stored label would file every nameless movement
 * (D-128). A statement row's description names either. One place for both the
 * rule an answer saves and the group its question sits in, so the two never disagree.
 */
import type { ClassifySubject } from '@nett/core/rules/index.ts';
import type { Ctx } from '../db.ts';
import { subjectOf } from './reclassify.ts';
import type { TxnSnapshot } from './reclassify.ts';

interface EvidenceRow {
  transaction_id: string;
  description: string;
  source: string;
  /** The bank feed created it (D-128). */
  feed_created: boolean;
}

export function subjectFrom(txn: TxnSnapshot, row: EvidenceRow | undefined): ClassifySubject | null {
  const base = subjectOf(txn);
  if (row !== undefined && row.description !== '') return { ...base, description: row.description };
  if (txn.merchant === null && (row?.source === 'sms' || row?.feed_created === true)) return null;
  return base;
}

/** The rule subject of each transaction (null: no rule can come from it). One query for all. */
export async function ruleSubjects(
  ctx: Ctx,
  txns: readonly TxnSnapshot[],
): Promise<Map<string, ClassifySubject | null>> {
  if (txns.length === 0) return new Map();
  const rows = await ctx.tx<EvidenceRow[]>`
    select distinct on (t.id) t.id as transaction_id, coalesce(sr.description, '') as description, t.source,
           exists (select 1 from nett.bank_feed_events fe where fe.transaction_id = t.id and fe.feed_created) as feed_created
    from nett.transactions t
    left join nett.evidence e on e.transaction_id = t.id and e.statement_row_id is not null
    left join nett.statement_rows sr on sr.id = e.statement_row_id
    where t.id = any(${txns.map((t) => t.id)}::uuid[])
    order by t.id, e.created_at nulls last`;
  const byId = new Map(rows.map((r) => [r.transaction_id, r]));
  return new Map(txns.map((txn) => [txn.id, subjectFrom(txn, byId.get(txn.id))]));
}
