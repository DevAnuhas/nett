/**
 * The person's bank messages that nothing read, from a sender they bound (D-132): what they can ask
 * Nett to learn the wording of (`learnSmsFormat`, docs/learned-formats.md §8.2). A message counts
 * while it is stored unread ('ignored': no plug-in and no learned wording read it) and its sender
 * is bound now to a live account. Unbinding the sender, or archiving its account, takes its
 * messages off the list, as learning would refuse them then. Owner-scoped through RLS; the text is
 * the person's own message, shown to them.
 */
import type { Ctx } from '../db.ts';
import { requireInt } from '../platform/validate.ts';

export interface UnreadSms {
  originalId: string;
  /** As stored and bound: `normalizeSender`'s one form. */
  sender: string;
  /** When it arrived, an ISO instant. */
  receivedAt: string;
  text: string;
  /** The account its sender is bound to. */
  accountId: string;
}

/** How many the list holds when the caller does not say. A caller may ask for up to 100. */
export const UNREAD_SMS_LIMIT = 20;
const MAX_LIMIT = 100;

interface UnreadRow {
  id: string;
  sender: string;
  body: string;
  received_at: Date;
  account_id: string;
}

/** Newest first, at most `limit` (default 20). */
export async function unreadBoundSms(ctx: Ctx, opts: { limit?: number } = {}): Promise<UnreadSms[]> {
  const limit = opts.limit === undefined ? UNREAD_SMS_LIMIT : requireInt(opts.limit, 'limit', 1, MAX_LIMIT);
  const rows = await ctx.tx<UnreadRow[]>`
    select o.id, o.sender, o.body, o.received_at, s.account_id
    from nett.originals o
    join nett.sms_senders s on s.owner_id = o.owner_id and s.sender = o.sender
    join nett.accounts a on a.owner_id = s.owner_id and a.id = s.account_id
    where o.kind = 'sms' and o.status = 'ignored' and a.archived_at is null
      and o.parse->>'learnRefused' is distinct from 'not_a_transaction'
    order by o.received_at desc, o.id
    limit ${limit}`;
  return rows.map((r) => ({
    originalId: r.id,
    sender: r.sender,
    receivedAt: r.received_at.toISOString(),
    text: r.body,
    accountId: r.account_id,
  }));
}
