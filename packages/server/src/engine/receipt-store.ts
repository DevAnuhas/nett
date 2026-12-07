/** Receipt photos: storage (content-addressed original), joining an existing line, filing its category. */
import { addDays } from '@nett/core/ledger/dates.ts';
import { sha256Hex } from '@nett/core/reconcile/index.ts';
import { merchantSimilarity } from '@nett/core/rules/index.ts';
import type { Ctx } from '../db.ts';
import { maybeOne, one } from '../db.ts';
import type { AttachReceiptInput } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { entryDate } from './entry-kit.ts';
import type { Places, Profile } from './places.ts';
import { classifiedByActor, loadSnapshot, reclassify } from './reclassify.ts';
import { insertEvidence } from './write.ts';

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
};

export async function storePhoto(
  ctx: Ctx,
  input: AttachReceiptInput,
  profile: Profile,
): Promise<{ id: string; existing: boolean }> {
  const ext = TYPES[input.mimeType];
  if (ext === undefined) throw new NettError('invalid_input', 'receipts are JPEG, PNG, WebP, HEIC or PDF');
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > MAX_BYTES) {
    throw new NettError('invalid_input', 'the file must be 1 byte to 10 MB');
  }
  const fingerprint = await sha256Hex(input.bytes);
  const found = maybeOne(
    await ctx.tx<
      { id: string }[]
    >`select id from nett.originals where kind = 'photo' and fingerprint = ${fingerprint}`,
  );
  if (found) return { id: found.id, existing: true };
  const year = entryDate(ctx, profile).slice(0, 4);
  const path = `${ctx.userId}/receipts/${year}/${crypto.randomUUID()}.${ext}`;
  await ctx.blobs.put(path, input.bytes, input.mimeType);
  const row = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, received_at, storage_path, file_name, mime_type, byte_size, via, status)
      values ('photo', ${fingerprint}, ${ctx.now}, ${path}, ${input.fileName?.slice(0, 200) ?? null}, ${input.mimeType},
              ${input.bytes.byteLength}, ${input.via}, 'parsed')
      returning id`,
  );
  return { id: row.id, existing: false };
}

/** Files an attached receipt's category when the transaction is still uncategorised. */
async function categorizeIfOpen(
  ctx: Ctx,
  places: Places,
  transactionId: string,
  categoryId: string | undefined,
): Promise<void> {
  if (categoryId === undefined) return;
  const txn = await loadSnapshot(ctx, places, transactionId);
  if (txn.lines.some((l) => l.systemRole === 'uncategorised')) {
    await reclassify(ctx, places, txn, {
      action: { type: 'categorize', categoryId },
      ruleId: null,
      confidence: 90,
      classifiedVia: classifiedByActor(ctx.actor.type, 'edit'),
    });
  }
}

interface ReceiptMatch {
  minor: number;
  currency: string;
  date: string;
  merchant: string | null;
  accountId: string | null;
}

/** Live matching outgoing payments without a receipt, ranked by date. */
export async function receiptJoinCandidates(
  ctx: Ctx,
  args: ReceiptMatch,
  transactionIds?: readonly string[],
): Promise<string[]> {
  const rows = await ctx.tx<{ id: string; merchant: string | null; purchase_date: unknown }[]>`
    select distinct t.id, t.merchant, t.purchase_date
    from nett.transactions t
    join nett.ledger_lines l on l.transaction_id = t.id
    join nett.accounts a on a.id = l.account_id and (a.kind in ('bank', 'credit_card', 'cash', 'wallet') or a.system_role = 'unassigned_payment')
    where t.state <> 'void' and l.amount_minor = ${-args.minor} and l.currency = ${args.currency}
      and (${transactionIds === undefined} or t.id = any(${[...(transactionIds ?? [])]}::uuid[]))
      and (${args.accountId}::uuid is null or l.account_id = ${args.accountId}::uuid)
      and t.purchase_date between ${addDays(args.date, -2)}::date and ${addDays(args.date, 1)}::date
      and not exists (select 1 from nett.evidence e where e.transaction_id = t.id and e.role = 'receipt')`;
  const candidates = rows
    .filter(
      (r) =>
        args.merchant === null || r.merchant === null || merchantSimilarity(args.merchant, r.merchant) >= 0.6,
    )
    .toSorted(
      (a, b) =>
        Math.abs(Date.parse(String(a.purchase_date).slice(0, 10)) - Date.parse(args.date)) -
        Math.abs(Date.parse(String(b.purchase_date).slice(0, 10)) - Date.parse(args.date)),
    );
  return candidates.map((candidate) => candidate.id);
}

/** The transaction exists for this user (not_found otherwise). */
export async function assertTransaction(ctx: Ctx, places: Places, transactionId: string): Promise<void> {
  await loadSnapshot(ctx, places, transactionId);
}

/** Adds the photo as receipt evidence and files the receipt's category if the transaction is still open. */
export async function attachTo(
  ctx: Ctx,
  places: Places,
  args: { transactionId: string; photoId: string; categoryId: string | undefined },
): Promise<void> {
  await insertEvidence(ctx, [
    { transactionId: args.transactionId, role: 'receipt', originalId: args.photoId },
  ]);
  await categorizeIfOpen(ctx, places, args.transactionId, args.categoryId);
}
