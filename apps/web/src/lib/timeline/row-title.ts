/**
 * Row titles in plain words for descriptions that are only a bank reference (design review 2):
 * "100000000001", "IB CEFT CHGS 100000000001", "100000000001:Int.Pd:03-11-2026 to 02-12-2026".
 * Display only: the stored description never changes, search still matches it, and the detail
 * sheet shows it. Pure.
 *
 * A description is a bank reference when, split at every character that is not a letter or digit,
 *   1. it has a reference number: a run of 6 or more digits (account, terminal and transfer
 *      references are 8 to 12; dates, times and branch codes are shorter), and
 *   2. every other piece is digits or one of the codes banks print around references
 *      (docs/bank-formats.md). One word outside the codes ("SAMPLE", "PAYPAL", "Fee") and it is
 *      not a reference: it says who or what, and stays.
 *
 * The new title comes only from what nett already knows about the transaction, never from the
 * text: its kind, its category, and the owner's own places. Nothing known, the raw text stays.
 */
import type { TransactionListItem } from '@nett/server/contracts.ts';

/** Codes printed around references, from docs/bank-formats.md. Upper case. */
const BANK_CODES: ReadonlySet<string> = new Set([
  'IB', // internet banking
  'CEFT', // the interbank transfer network
  'CHG',
  'CHGS', // charges
  'INT',
  'PD', // "Int.Pd": interest paid
  'TO', // "Int.Pd:<from> to <to>"
  'SET',
  'QUA',
  'CHRG', // "SET_QUA_CHRG_<yyyymm>_<n>": a quarterly charge
]);

const PIECE = /[\p{L}\p{M}\p{N}]+/gu;
const DIGITS = /^\d+$/u;
const REFERENCE_NUMBER = /^\d{6,}$/u;
/** counterpartLabel for a transfer with one of the owner's money places (engine/views.ts). */
const DIRECTION = /^(?<direction>To|From) (?<place>.+)$/u;

export function isBankReference(text: string): boolean {
  const pieces = text.normalize('NFKC').match(PIECE) ?? [];
  return (
    pieces.some((p) => REFERENCE_NUMBER.test(p)) &&
    pieces.every((p) => DIGITS.test(p) || BANK_CODES.has(p.toUpperCase()))
  );
}

type TitleFacts = Pick<TransactionListItem, 'kind' | 'counterpartLabel'>;

function transferTitle(item: TitleFacts, ownPlaces: readonly string[] | null): string | null {
  if (item.kind !== 'transfer' || ownPlaces === null) return null;
  const g = DIRECTION.exec(item.counterpartLabel)?.groups;
  if (g?.place === undefined || !ownPlaces.includes(g.place)) return null;
  return `Transfer ${g.direction === 'To' ? 'to' : 'from'} ${g.place}`;
}

/** Plain words from what nett knows about the transaction, or null when it knows nothing that names it. */
function knownTitle(item: TitleFacts, ownPlaces: readonly string[] | null): string | null {
  if (item.kind === 'fee' || item.counterpartLabel === 'Bank fees') return 'Bank fee';
  if (item.kind === 'interest' || item.counterpartLabel === 'Interest') return 'Interest';
  return transferTitle(item, ownPlaces);
}

/**
 * The title a timeline row and its sheet show: the merchant or description, or plain words when
 * that is only a bank reference and nett knows what the transaction is. `ownPlaces` are the names
 * of the owner's money places (null when they could not be loaded: transfers then keep their text).
 */
export function rowTitle(
  item: Pick<TransactionListItem, 'merchant' | 'description' | 'kind' | 'counterpartLabel'>,
  ownPlaces: readonly string[] | null,
): string {
  const raw = item.merchant ?? item.description;
  return isBankReference(raw) ? (knownTitle(item, ownPlaces) ?? raw) : raw;
}
