/** Bank-feed overlap at the account's normal posting lock, shared by later SMS and manual entry. */
import { addDays } from '@nett/core/ledger/dates.ts';
import { normalizeMerchant } from '@nett/core/parsers/index.ts';
import type { Money, TxnDraft } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { NettError } from '../errors.ts';
import { lockPlace, STATEMENT_KINDS } from './places.ts';
import type { Places } from './places.ts';
import { toMinor } from './rows.ts';

const WINDOW_DAYS = 7;
const MAX_CANDIDATES = 1200;

interface FeedLine {
  transaction_id: string;
  event_key: string;
  amount_minor: unknown;
  currency: string;
  description: string;
  purchase_date: string;
  cleared_on: string | null;
  sms_seen: boolean;
}

interface AccountMovement {
  accountId: string;
  date: string;
  amount: Money;
  description: string | null;
}

type FeedMatch = { kind: 'none' } | { kind: 'hold' } | { kind: 'join'; transactionId: string };

function matchesDescription(row: FeedLine, description: string | null): boolean {
  if (description === null) return false;
  const name = normalizeMerchant(description);
  return name.length > 0 && name === normalizeMerchant(row.description);
}

function sameDay(row: FeedLine, date: string): boolean {
  return row.purchase_date === date || row.cleared_on === date;
}

function samePostingGroup(lines: FeedLine[], movement: AccountMovement): boolean {
  const totals = new Map<string, { count: number; amount: bigint }>();
  for (const line of lines) {
    if (!line.event_key.startsWith('group:') || line.currency !== movement.amount.currency) continue;
    const id = line.event_key.slice(0, 42);
    const current = totals.get(id) ?? { count: 0, amount: 0n };
    totals.set(id, { count: current.count + 1, amount: current.amount + BigInt(toMinor(line.amount_minor)) });
  }
  return [...totals.values()].some(
    (group) => group.count > 1 && group.amount === BigInt(movement.amount.minor),
  );
}

/** One source can claim each canonical posting at most once. Ambiguous candidates remain open. */
export async function matchFeedEvidence(
  ctx: Ctx,
  movement: AccountMovement,
  source: 'sms' | 'manual',
): Promise<FeedMatch> {
  const { accountId, date, amount, description } = movement;
  const from = addDays(date, -WINDOW_DAYS);
  const until = addDays(date, WINDOW_DAYS);
  const rows = await ctx.tx<FeedLine[]>`
    select t.id as transaction_id, e.event_key, l.amount_minor, l.currency, t.description,
           t.purchase_date, l.cleared_on, exists (
             select 1 from nett.evidence ev left join nett.originals o on o.id = ev.original_id
             where ev.transaction_id = t.id and ev.role = 'sms'
               and coalesce(o.parse->>'accountId', ${accountId}) = ${accountId}
           ) as sms_seen
    from nett.bank_feed_sources s
    join nett.bank_feed_events e on e.source_id = s.id and e.owner_id = s.owner_id
    join nett.transactions t on t.id = e.transaction_id
    join nett.ledger_lines l on l.transaction_id = t.id and l.account_id = s.account_id
    where s.account_id = ${accountId} and t.state <> 'void'
      and (t.purchase_date between ${from} and ${until} or l.cleared_on between ${from} and ${until})
    order by t.id, l.id limit ${MAX_CANDIDATES + 1}
    for no key update of t nowait`;
  if (rows.length > MAX_CANDIDATES || samePostingGroup(rows, movement)) return { kind: 'hold' };
  const candidates = rows.filter((row) => {
    const bank = toMinor(row.amount_minor);
    const sameSign = Math.sign(bank) === Math.sign(amount.minor);
    return (
      Math.abs(Math.abs(bank) - Math.abs(amount.minor)) <= 1 ||
      matchesDescription(row, description) ||
      (row.currency !== amount.currency && sameSign && sameDay(row, date))
    );
  });
  const [line] = candidates;
  if (line === undefined) return { kind: 'none' };
  if (
    candidates.length !== 1 ||
    (source === 'sms' && line.sms_seen) ||
    line.currency !== amount.currency ||
    toMinor(line.amount_minor) !== amount.minor ||
    !sameDay(line, date) ||
    (description !== null && !matchesDescription(line, description))
  ) {
    return { kind: 'hold' };
  }
  return { kind: 'join', transactionId: line.transaction_id };
}

/** Explicit manual adds keep their input. A likely duplicate needs review before posting. */
export async function guardBankEntry(ctx: Ctx, places: Places, draft: TxnDraft): Promise<void> {
  const bankLegs = draft.lines
    .flatMap((line) => {
      const accountId = places.resolve(line.place);
      return STATEMENT_KINDS.has(places.get(accountId).kind) ? [{ accountId, line }] : [];
    })
    .toSorted((a, b) => a.accountId.localeCompare(b.accountId));
  for (const { accountId, line } of bankLegs) {
    // oxlint-disable-next-line no-await-in-loop -- shared posting locks are acquired in stable order
    await lockPlace(ctx, 'import', accountId);
    // oxlint-disable-next-line no-await-in-loop -- read the feed while the same account lock is held
    const overlap = await matchFeedEvidence(
      ctx,
      {
        accountId,
        date: draft.purchaseDate,
        description: draft.description,
        amount: { minor: line.amount, currency: line.currency },
      },
      'manual',
    );
    if (overlap.kind !== 'none') {
      throw new NettError(
        'conflict',
        'This entry may already be in the bank feed. Review the existing payment before adding it.',
      );
    }
  }
}
