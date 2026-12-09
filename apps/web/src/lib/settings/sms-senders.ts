/**
 * The senders a person binds to one of their accounts (D-132): for a bank Nett has no plug-in for,
 * the name or number its messages come from, and the account they are for. Pure: the Settings
 * list is built here from what the server returns, and changed here as the person adds and removes.
 */
import type { NettError } from '@nett/server/errors.ts';
import type { SmsSender, StatementAccount } from '@nett/server/formats.ts';

/** A bound sender as Settings lists it: in `normalizeSender`'s one form, with its account's name. */
export interface BoundSender {
  sender: string;
  accountId: string;
  accountName: string;
  /** The account is archived: Nett reads none of this sender's messages until it is live again. */
  archived: boolean;
}

export interface SmsSendersView {
  senders: BoundSender[];
  /** The live bank accounts and cards a sender can be added for (`statementAccounts`). */
  accounts: StatementAccount[];
}

/**
 * Each bound sender with its account's name. A sender whose account is not among `places` is left
 * out: a binding lives only as long as its account (the foreign key cascades), so its account was
 * deleted, and the binding with it, between the two reads.
 */
export function smsSendersView(
  senders: readonly SmsSender[],
  places: readonly { id: string; name: string; archived: boolean }[],
  accounts: StatementAccount[],
): SmsSendersView {
  const byId = new Map(places.map((p) => [p.id, p]));
  const named = senders.flatMap(({ sender, accountId }) => {
    const place = byId.get(accountId);
    return place === undefined
      ? []
      : [{ sender, accountId, accountName: place.name, archived: place.archived }];
  });
  return { senders: named, accounts };
}

/**
 * The list with `added` in it, once: in its place when it is already listed, else last. Never
 * re-sorted: the server sorts by sender in the database's collation (`listSmsSenders`), which
 * code-unit order here could contradict, and the refreshed page's list, in that order, replaces
 * this one.
 */
export function withSender(rows: readonly BoundSender[], added: BoundSender): BoundSender[] {
  if (!rows.some((r) => r.sender === added.sender)) return [...rows, added];
  return rows.map((r) => (r.sender === added.sender ? added : r));
}

export function withoutSender(rows: readonly BoundSender[], sender: string): BoundSender[] {
  return rows.filter((r) => r.sender !== sender);
}

/**
 * A refused sender, in the server's words: `bindSmsSender` words its refusals for people (no sender
 * Nett can name, a plug-in bank's own id, not a live bank account or card, already set up for
 * another account). Anything else keeps the default copy.
 */
export function senderRefusal(error: NettError): { title: string; message: string } | undefined {
  return error.code === 'invalid_input' || error.code === 'conflict'
    ? { title: 'Sender not added', message: error.message }
    : undefined;
}
