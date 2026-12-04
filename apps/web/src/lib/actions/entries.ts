'use server';
/** Fast add, cash counts and receipt photos. */
import { refresh } from 'next/cache';
import { inputSchemas } from '@nett/mcp/schemas.ts';
import { entries } from '@nett/server';
import type { AttachReceiptResult, CashCountResult, TransactionDetail } from '@nett/server/contracts.ts';
import { mutate } from '@/lib/data/mutate';
import type { ActionResult } from '@/lib/data/result';
import { uiError } from '@/lib/ui-error';

export async function addTransactionAction(input: unknown): Promise<ActionResult<TransactionDetail>> {
  const parsed = inputSchemas.add_transaction.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'add_transaction',
    real: async (ctx) => entries.addTransaction(ctx, { ...parsed.data, source: 'manual' }),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      const base = f.fixtureDetail(f.transactions[1]?.id ?? '');
      return {
        ...base,
        description: parsed.data.description,
        amount: { ...parsed.data.amount, minor: -parsed.data.amount.minor },
      };
    },
    target: (r) => ({ type: 'transaction', id: r.id }),
  });
  if (result.ok) refresh();
  return result;
}

export async function recordCashCountAction(input: unknown): Promise<ActionResult<CashCountResult>> {
  const parsed = inputSchemas.record_cash_count.safeParse(input);
  if (!parsed.success) return { ok: false, error: uiError('invalid_input') };
  const result = await mutate({
    action: 'record_cash_count',
    real: async (ctx) => entries.recordCashCount(ctx, parsed.data),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return f.cashCountFor(parsed.data.countedMinor);
    },
  });
  if (result.ok) refresh();
  return result;
}

const RECEIPT_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']);
const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

/** Stores the photo as a receipt on a transaction. Nett never reads images; the user's agent can. */
export async function attachReceiptAction(formData: FormData): Promise<ActionResult<AttachReceiptResult>> {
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
    real: async (ctx) =>
      entries.attachReceipt(ctx, {
        bytes,
        mimeType: file.type,
        fileName: file.name,
        transactionId,
        via: 'web',
      }),
    fixture: () => ({ originalId: crypto.randomUUID(), transactionId, created: false, joined: false }),
    target: (r) => ({ type: 'transaction', id: r.transactionId }),
    detail: { bytes: file.size },
  });
}
