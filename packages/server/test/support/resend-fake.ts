/**
 * A Resend double for tests (no test ever uses the real key). Build one per test: it keeps contacts
 * by id as Resend does (one per address), records every call and every email, and fails a call
 * when the test queued a failure for it (a send's refusal sends nothing; a send's other failures
 * lose the answer after the email went). It refuses what the real adapter refuses (a malformed
 * contact id, an idempotency key out of range), so a test cannot pass with a call production would
 * never make.
 */
import type { ContactFields } from '@nett/core/news.ts';
import { ResendError, isResendContactId } from '../../src/news/resend.ts';
import type { OutgoingEmail, ResendPort } from '../../src/news/resend.ts';

export interface FakeContact {
  id: string;
  email: string;
  unsubscribed: boolean;
  properties: ContactFields['properties'];
}

type Operation = 'upsert' | 'update' | 'get' | 'delete' | 'send';

export interface FakeResend extends ResendPort {
  /** Contacts by id. */
  readonly contacts: Map<string, FakeContact>;
  /** Every email sent, in order. */
  readonly sent: OutgoingEmail[];
  /** Every call, in order: `upsert <email>`, `update <id>`, `get <id>`, `delete <id>`, `send <key>`. */
  readonly calls: string[];
  /** The next call of `operation` fails with `error` (queued, one per call). */
  failNext: (operation: Operation, error: ResendError) => void;
  /** A contact by address. */
  contactFor: (email: string) => FakeContact | undefined;
}

function checkedId(id: string): string {
  if (!isResendContactId(id)) throw new RangeError('Resend: not a contact id');
  return id;
}

export function fakeResend(): FakeResend {
  const contacts = new Map<string, FakeContact>();
  const sent: OutgoingEmail[] = [];
  const calls: string[] = [];
  const failures: Record<Operation, ResendError[]> = {
    upsert: [],
    update: [],
    get: [],
    delete: [],
    send: [],
  };
  const sentKeys = new Set<string>();

  function fail(operation: Operation): void {
    const error = failures[operation].shift();
    if (error !== undefined) throw error;
  }

  function contactFor(email: string): FakeContact | undefined {
    return [...contacts.values()].find((c) => c.email === email);
  }

  return {
    contacts,
    sent,
    calls,
    contactFor,
    failNext(operation, error) {
      failures[operation].push(error);
    },
    async upsertContact(fields) {
      calls.push(`upsert ${fields.email}`);
      fail('upsert');
      const existing = contactFor(fields.email);
      const contact: FakeContact = {
        id: existing?.id ?? crypto.randomUUID(),
        email: fields.email,
        unsubscribed: fields.unsubscribed,
        properties: fields.properties,
      };
      contacts.set(contact.id, contact);
      return { id: contact.id };
    },
    async updateContact(id, fields) {
      calls.push(`update ${checkedId(id)}`);
      fail('update');
      const contact = contacts.get(id);
      if (contact === undefined) return 'absent';
      contacts.set(id, {
        ...contact,
        unsubscribed: fields.unsubscribed ?? contact.unsubscribed,
        properties: fields.properties ?? contact.properties,
      });
      return 'updated';
    },
    async getContact(id) {
      calls.push(`get ${checkedId(id)}`);
      fail('get');
      const contact = contacts.get(id);
      return contact === undefined ? 'absent' : { unsubscribed: contact.unsubscribed };
    },
    async deleteContact(id) {
      calls.push(`delete ${checkedId(id)}`);
      fail('delete');
      return contacts.delete(id) ? 'deleted' : 'absent';
    },
    async sendEmail(email) {
      if (email.idempotencyKey.length === 0 || email.idempotencyKey.length > 256) {
        throw new RangeError('Resend: the idempotency key must be 1 to 256 characters');
      }
      calls.push(`send ${email.idempotencyKey}`);
      // A refusal sends nothing; any other failure is an answer lost after the email may have gone,
      // so it is recorded as sent, then the failure is thrown (as Resend can).
      const failure = failures.send.shift();
      if (failure?.definite === true) throw failure;
      // Resend keeps a key 24 hours: the same key never sends twice.
      if (!sentKeys.has(email.idempotencyKey)) {
        sentKeys.add(email.idempotencyKey);
        sent.push(email);
      }
      if (failure !== undefined) throw failure;
      return { id: crypto.randomUUID() };
    },
  };
}

/** A refusal Resend answers with (4xx: surely nothing done) or an outage (unknown). */
export function resendRefusal(name = 'validation_error', status = 422): ResendError {
  return new ResendError('http', { status, resendName: name });
}

export function resendOutage(): ResendError {
  return new ResendError('timeout');
}
