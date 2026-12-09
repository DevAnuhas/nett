/** Periodic checks (scheduler): never-posted estimates behind a checkpoint, stale MMF prices, FD maturity. */
import { addDays, dateInZone, formatShortDate } from '@nett/core/ledger/dates.ts';
import { neverPostedQuestion } from '@nett/core/questions/index.ts';
import { refreshMemoryProposals } from '../ai/memory-proposals.ts';
import type { Ctx } from '../db.ts';
import { enqueueNotification } from '../notify.ts';
import type { Profile } from './places.ts';
import { persistQuestion } from '../questions-store.ts';
import { toDate, toMinor } from './rows.ts';

/** Estimates dated a week or more before the latest checkpoint of their place never posted. */
export async function flagNeverPosted(ctx: Ctx, profile: Profile): Promise<number> {
  const rows = await ctx.tx<
    {
      id: string;
      purchase_date: Date;
      amount_minor: unknown;
      currency: string;
      merchant: string | null;
      description: string;
      place_name: string;
    }[]
  >`
    select distinct on (t.id) t.id, t.purchase_date, l.amount_minor, l.currency, t.merchant, t.description, a.name as place_name
    from nett.transactions t
    join nett.ledger_lines l on l.transaction_id = t.id and l.clear_state = 'pending'
    join nett.accounts a on a.id = l.account_id
    join nett.latest_checkpoints cp on cp.account_id = l.account_id
    where t.state = 'estimated' and t.purchase_date <= cp.as_of - 7
      and not exists (select 1 from nett.questions q where q.transaction_id = t.id and q.kind = 'never_posted')
      and not exists (select 1 from nett.bank_feed_events e join nett.bank_feed_sources s
                      on s.id = e.source_id and s.owner_id = e.owner_id
                      where e.transaction_id = t.id and s.account_id = l.account_id)
    order by t.id`;
  for (const r of rows) {
    const amount = toMinor(r.amount_minor);
    const draft = neverPostedQuestion({
      env: { thresholdMajor: profile.thresholdMajor },
      transactionId: r.id,
      placeName: r.place_name,
      facts: {
        amount: { minor: Math.abs(amount), currency: r.currency.trim() },
        direction: amount < 0 ? 'out' : 'in',
        date: toDate(r.purchase_date),
        counterparty: r.merchant ?? r.description,
        preposition: r.merchant === null ? 'to' : 'at',
      },
    });
    // oxlint-disable-next-line no-await-in-loop -- few rows; each needs its own state change and question
    await ctx.tx`update nett.transactions set state = 'needs_review', review_reason = 'never_posted' where id = ${r.id}`;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await persistQuestion(ctx, draft, { transactionId: r.id });
  }
  await refreshMemoryProposals(
    ctx,
    rows.map((row) => row.id),
  );
  return rows.length;
}

const STALE_PRICE_DAYS = 7;

/** MMF prices older than 7 days and fixed deposits inside their reminder window -> notifications. */
export async function holdingReminders(ctx: Ctx, profile: Profile): Promise<number> {
  const today = dateInZone(ctx.now, profile.timeZone);
  const holdings = await ctx.tx<
    {
      id: string;
      kind: string;
      name: string;
      maturity_date: Date | null;
      reminder_days: number | null;
      price_as_of: Date | null;
    }[]
  >`
    select h.id, h.kind, h.name, h.maturity_date, h.reminder_days,
           (select max(p.as_of) from nett.holding_prices p where p.holding_id = h.id) as price_as_of
    from nett.holdings h where h.closed_at is null`;
  let sent = 0;
  for (const h of holdings) {
    if (
      h.kind === 'mmf' &&
      (h.price_as_of === null || toDate(h.price_as_of) < addDays(today, -STALE_PRICE_DAYS))
    ) {
      // oxlint-disable-next-line no-await-in-loop -- outbox rows, deduplicated per holding and day
      await enqueueNotification(ctx, {
        kind: 'alert',
        title: 'Update a fund price',
        body: `${h.name} has no price from the last ${STALE_PRICE_DAYS} days.`,
        url: '/plan',
        dedupeKey: `mmf_stale:${h.id}:${today}`,
      });
      sent += 1;
    }
    if (h.kind === 'fixed_deposit' && h.maturity_date !== null) {
      const maturity = toDate(h.maturity_date);
      if (maturity >= today && addDays(maturity, -(h.reminder_days ?? 7)) <= today) {
        // oxlint-disable-next-line no-await-in-loop -- see above
        await enqueueNotification(ctx, {
          kind: 'fd_maturity',
          title: 'Fixed deposit maturing',
          body: `${h.name} matures on ${formatShortDate(maturity)}.`,
          url: '/plan',
          dedupeKey: `fd:${h.id}:${maturity}`,
        });
        sent += 1;
      }
    }
  }
  return sent;
}
