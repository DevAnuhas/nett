'use server';
/** Fast add, cash counts, receipt photos, and Undo of what was just added (D-070). */
import { refresh } from 'next/cache';
import { z } from 'zod';
import { inputSchemas } from '@nett/mcp/schemas.ts';
import { entries } from '@nett/server';
import type {
  AttachReceiptResult,
  CashCountResult,
  TransactionDetail,
  UndoEntryResult,
  UndoTicket,
} from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { explainEntryRefusal } from '@/lib/entries/refusals';
import { FIXTURE_VERSION, UNDO_FAILED_TITLE } from '@/lib/entries/undo';
import { uiError } from '@/lib/ui-error';

/** A payment just added, and what its Undo needs. */
export interface AddedEntry {
  detail: TransactionDetail;
  undo: UndoTicket;
}

export async function addTransactionAction(input: unknown): Promise<ActionResult<AddedEntry>> {
  const parsed = inputSchemas.add_transaction.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'add_transaction',
    real: async (ctx) => {
      const detail = await entries.addTransaction(ctx, { ...parsed.data, source: 'manual' });
      const version = await entries.entryVersion(ctx, detail.id, 'add');
      return { detail, undo: { transactionId: detail.id, flow: 'add' as const, version } };
    },
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      const base = f.fixtureDetail(f.transactions[1]?.id ?? '');
      const sign = parsed.data.direction === 'out' ? -1 : 1;
      const detail = {
        ...base,
        description: parsed.data.description,
        amount: { ...parsed.data.amount, minor: sign * parsed.data.amount.minor },
      };
      return { detail, undo: { transactionId: detail.id, flow: 'add' as const, version: FIXTURE_VERSION } };
    },
    target: (r) => ({ type: 'transaction', id: r.detail.id }),
    // The iPhone app's alert title for a refused Add.
    explain: explainEntryRefusal('Not added'),
  });
  if (result.ok) refresh();
  return result;
}

/** A cash count, and what Undo needs when it posted a gap (null: nothing was posted to undo). */
export interface CountedCash {
  result: CashCountResult;
  undo: UndoTicket | null;
}

export async function recordCashCountAction(input: unknown): Promise<ActionResult<CountedCash>> {
  const parsed = inputSchemas.record_cash_count.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'record_cash_count',
    real: async (ctx) => {
      const counted = await entries.recordCashCount(ctx, parsed.data);
      const id = counted.transactionId;
      if (id === null) return { result: counted, undo: null };
      return {
        result: counted,
        undo: {
          transactionId: id,
          flow: 'cash_count' as const,
          version: await entries.entryVersion(ctx, id, 'cash_count'),
        },
      };
    },
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      const counted = f.cashCountFor(parsed.data.countedMinor);
      const id = counted.transactionId;
      return {
        result: counted,
        undo:
          id === null ? null : { transactionId: id, flow: 'cash_count' as const, version: FIXTURE_VERSION },
      };
    },
  });
  if (result.ok) refresh();
  return result;
}

const UNDO = z.object({
  transactionId: z.uuid(),
  flow: z.enum(['add', 'cash_count', 'settle']),
  version: z.string().max(200),
});

/**
 * Undo of an entry just made: voids it with its flow's reason, through the one void path, audited
 * as a void. A refusal (the entry changed, was matched or built on since) comes back in its own words.
 */
export async function undoEntryAction(input: unknown): Promise<ActionResult<UndoEntryResult>> {
  const parsed = UNDO.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const ticket = parsed.data;
  const result = await mutate({
    action: 'void_transaction',
    real: async (ctx) => entries.undoEntry(ctx, ticket),
    fixture: () => ({ transactionId: ticket.transactionId, voided: true }),
    target: (r) => ({ type: 'transaction', id: r.transactionId }),
    detail: { undo: ticket.flow },
    explain: (error) =>
      error.detail?.refusal === undefined ? undefined : { title: UNDO_FAILED_TITLE, message: error.message },
  });
  if (result.ok) refresh();
  return result;
}

const RECEIPT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']);
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

/** A receipt attached, with the transaction's version after it, for the Undo of a payment just added. */
export interface AttachedReceipt extends AttachReceiptResult {
  version: string;
}

/** Stores the photo as a receipt on a transaction. Nett never reads images; the user's agent can. */
export async function attachReceiptAction(formData: FormData): Promise<ActionResult<AttachedReceipt>> {
  const file = formData.get('photo');
  const transactionId = formData.get('transactionId');
  if (!(file instanceof File) || typeof transactionId !== 'string') {
    return { ok: false, error: uiError('invalid_input') };
  }
  if (!RECEIPT_TYPES.has(file.type) || file.size === 0 || file.size > MAX_RECEIPT_BYTES) {
    return {
      ok: false,
      error: {
        code: 'unsupported',
        title: 'Photo not saved',
        message: 'Use a JPEG, PNG, HEIC or PDF under 5 MB.',
        retryable: false,
      },
    };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return mutate({
    action: 'attach_receipt',
    real: async (ctx) => {
      const attached = await entries.attachReceipt(ctx, {
        bytes,
        mimeType: file.type,
        fileName: file.name,
        transactionId,
        via: 'web',
      });
      return { ...attached, version: await entries.entryVersion(ctx, attached.transactionId, 'add') };
    },
    fixture: () => ({
      originalId: crypto.randomUUID(),
      transactionId,
      created: false,
      joined: false,
      version: FIXTURE_VERSION,
    }),
    target: (r) => ({ type: 'transaction', id: r.transactionId }),
    detail: { bytes: file.size },
  });
}
