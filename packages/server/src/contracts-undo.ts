/**
 * Undo of an entry just made (D-070): after Add, Count cash and Settle up the client offers Undo for
 * a few seconds; it voids the entry, so it stays in history as void. Split out of contracts.ts only
 * to keep that file under the line limit; contracts.ts exports every name.
 */

/** What made the entry. It decides the void reason ("added by mistake", …). */
export type UndoFlow = 'add' | 'cash_count' | 'settle';

/**
 * What a client keeps to undo an entry it just made: the transaction, the flow, and the entry's
 * version right after the write (`entries.entryVersion`, an opaque string). Undo refuses once the
 * version has moved: the entry was changed, matched or built on since.
 */
export interface UndoTicket {
  transactionId: string;
  flow: UndoFlow;
  version: string;
}

export type UndoEntryInput = UndoTicket;

/**
 * Why Undo refused (NettError `conflict`, `detail.refusal`; the message says it in words):
 * - already_void: voided some other way meanwhile;
 * - statement: a bank statement confirms it;
 * - bank_message: a bank SMS or statement row was matched to it;
 * - linked: another payment is linked to it (refund, fee, settles, duplicate);
 * - counted_since: its cash place was counted again after it;
 * - changed: anything else about it changed (edited, answered, re-filed, a receipt added).
 */
export type UndoRefusal =
  | 'already_void'
  | 'statement'
  | 'bank_message'
  | 'linked'
  | 'counted_since'
  | 'changed';

export interface UndoEntryResult {
  transactionId: string;
  /** False when an earlier Undo of the same entry had already voided it (a retry): nothing changed. */
  voided: boolean;
}
