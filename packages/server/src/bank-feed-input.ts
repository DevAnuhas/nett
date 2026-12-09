import { daysBetween, isIsoDate } from '@nett/core/ledger/dates.ts';
import { z } from 'zod';

const id = z.uuid().transform((value) => value.toLowerCase());
const day = z.iso.date().refine(isIsoDate, 'Expected a real calendar date');
const coverage = z
  .strictObject({ from: day, to: day })
  .refine(
    ({ from, to }) => from <= to && daysBetween(from, to) <= 30,
    'Use a booking window of at most 31 days',
  );

const observation = z
  .strictObject({
    occurrenceId: id,
    // A stable, opaque event identity, when the source can actually attest to it.
    eventId: id.optional(),
    posting: z.strictObject({ groupId: id, role: z.enum(['principal', 'fee']) }).optional(),
    state: z.enum(['booked', 'pending', 'hold']),
    amount: z.strictObject({
      minor: z.int().refine((minor) => minor !== 0),
      currency: z.string().regex(/^[A-Z]{3}$/u),
    }),
    bookingDate: day.optional(),
    purchaseDate: day.optional(),
    effectiveDate: day.optional(),
    description: z.string().trim().min(1).max(120).optional(),
    matchTransactionId: id.optional(),
  })
  .refine(
    (row) => row.eventId === undefined || row.posting === undefined,
    'Choose one stable event identity',
  );

export const bankFeedBatch = z.strictObject({
  batchId: id,
  sourceId: id,
  accountId: id,
  captureId: id,
  coverage,
  statementAnchorId: id.optional(),
  rows: z
    .array(observation)
    .min(1)
    .max(40)
    .refine(
      (rows) => new Set(rows.map((row) => row.occurrenceId)).size === rows.length,
      'Each occurrenceId must be distinct inside a capture',
    ),
});

export const bankFeedApply = z.strictObject({
  batch: bankFeedBatch,
  previewFingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
});

export const bankFeedStatus = z.strictObject({ batchId: id });
export type BankFeedBatch = z.output<typeof bankFeedBatch>;
export type BankFeedApply = z.output<typeof bankFeedApply>;
export type BankFeedRow = BankFeedBatch['rows'][number];
