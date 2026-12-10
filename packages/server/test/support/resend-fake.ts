/**
 * A Resend double for tests (no test ever uses the real key). Build one per test: it keeps contacts
 * by id as Resend does (one per address), records every call and every email, and refuses what the
 * real adapter refuses (a malformed contact id or address, an idempotency key out of range), so a
 * test cannot pass with a call production would never make.
 *
 * What Resend does with a call and what the caller is told are separate, as they are for real:
 * - `failNext(op, error)`: the next call of `op` fails with `error` and Resend did nothing (a
 *   refusal, or a request that never arrived); with `{ landed: true }` Resend applied it and only
 *   the answer was lost (a timeout after the work was done).
 * - `fate`: when set, every contact call asks it (the model test): Resend applies the call now,
 *   later (`late`: the caller has its answer first, then a test runs the effect) or never, and the
 *   caller is told `ok` or an error.
 * A send's refusal sends nothing; a send's other failures lose the answer after the email went.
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

export type Operation = 'upsert' | 'update' | 'get' | 'delete' | 'send' | 'get-email' | 'unsubscribe-email';

/** One contact call, as `fate` sees it. */
export interface FakeCall {
  op: Exclude<Operation, 'send'>;
  /** The contact id or the address the call names. */
  key: string;
  signal?: AbortSignal;
}

/** What happens to one call: whether and when Resend applies it, and what the caller is told. */
export interface CallFate {
  applies: 'now' | 'later' | 'never';
  /** `ok` needs `applies: 'now'`. */
  answer: 'ok' | ResendError;
}

export interface FakeResend extends ResendPort {
  /** Contacts by id. */
  readonly contacts: Map<string, FakeContact>;
  /** Every email sent, in order. */
  readonly sent: OutgoingEmail[];
  /**
   * Every call, in order: `upsert <email>`, `update <id>`, `get <id>`, `delete <id>`,
   * `get-email <email>`, `unsubscribe-email <email>`, `send <key>`.
   */
  readonly calls: string[];
  /** The next call of `operation` fails with `error` (queued, one per call); see the module's notes. */
  failNext: (operation: Operation, error: ResendError, opts?: { landed?: boolean }) => void;
  /** A contact by address. */
  contactFor: (email: string) => FakeContact | undefined;
  /** Decides each contact call's fate (the model test). Unset: every call applies now and answers ok. */
  fate: ((call: FakeCall) => Promise<CallFate>) | null;
  /** Effects Resend applies after the caller had its answer, in the order they were made. */
  readonly late: (() => void)[];
}

function checkedId(id: string): string {
  if (!isResendContactId(id)) throw new RangeError('Resend: not a contact id');
  return id;
}

function checkedAddress(email: string): string {
  if (!email.includes('@') || email.length > 254) throw new RangeError('Resend: not an address');
  return email;
}

interface Queued {
  error: ResendError;
  landed: boolean;
}

/**
 * Contact ids shaped like Resend's: `prefix` and a count. Random by default, so no two fakes (and no
 * two test files' rows) share one; the model test passes a seeded prefix so a run repeats itself.
 */
export function contactIds(prefix = crypto.randomUUID().slice(0, 8)): () => string {
  let next = 0;
  return () => {
    next += 1;
    return `${prefix}-0000-4000-8000-${String(next).padStart(12, '0')}`;
  };
}

export function fakeResend(config: { ids?: () => string } = {}): FakeResend {
  const contacts = new Map<string, FakeContact>();
  const sent: OutgoingEmail[] = [];
  const calls: string[] = [];
  const late: (() => void)[] = [];
  const failures: Record<Operation, Queued[]> = {
    upsert: [],
    update: [],
    get: [],
    delete: [],
    send: [],
    'get-email': [],
    'unsubscribe-email': [],
  };
  const sentKeys = new Set<string>();
  const newId = config.ids ?? contactIds();

  function contactFor(email: string): FakeContact | undefined {
    return [...contacts.values()].find((c) => c.email === email);
  }

  const fake: FakeResend = {
    contacts,
    sent,
    calls,
    late,
    contactFor,
    fate: null,
    failNext(operation, error, opts = {}) {
      failures[operation].push({ error, landed: opts.landed === true });
    },
    async upsertContact(fields, opts = {}) {
      return perform({ op: 'upsert', key: checkedAddress(fields.email), signal: opts.signal }, () => {
        const contact: FakeContact = {
          id: contactFor(fields.email)?.id ?? newId(),
          email: fields.email,
          unsubscribed: fields.unsubscribed,
          properties: fields.properties,
        };
        contacts.set(contact.id, contact);
        return { id: contact.id };
      });
    },
    async updateContact(id, fields, opts = {}) {
      return perform({ op: 'update', key: checkedId(id), signal: opts.signal }, () => {
        const contact = contacts.get(id);
        if (contact === undefined) return 'absent' as const;
        contacts.set(id, {
          ...contact,
          unsubscribed: fields.unsubscribed ?? contact.unsubscribed,
          properties: fields.properties ?? contact.properties,
        });
        return 'updated' as const;
      });
    },
    async getContact(id, opts = {}) {
      return perform({ op: 'get', key: checkedId(id), signal: opts.signal }, () => {
        const contact = contacts.get(id);
        return contact === undefined ? ('absent' as const) : { unsubscribed: contact.unsubscribed };
      });
    },
    async getContactByEmail(email, opts = {}) {
      return perform({ op: 'get-email', key: checkedAddress(email), signal: opts.signal }, () => {
        const contact = contactFor(email);
        return contact === undefined
          ? ('absent' as const)
          : { id: contact.id, unsubscribed: contact.unsubscribed };
      });
    },
    async unsubscribeByEmail(email, opts = {}) {
      return perform({ op: 'unsubscribe-email', key: checkedAddress(email), signal: opts.signal }, () => {
        const contact = contactFor(email);
        if (contact === undefined) return 'absent' as const;
        contacts.set(contact.id, { ...contact, unsubscribed: true });
        return { id: contact.id };
      });
    },
    async deleteContact(id, opts = {}) {
      return perform({ op: 'delete', key: checkedId(id), signal: opts.signal }, () =>
        contacts.delete(id) ? ('deleted' as const) : ('absent' as const),
      );
    },
    async sendEmail(email) {
      if (email.idempotencyKey.length === 0 || email.idempotencyKey.length > 256) {
        throw new RangeError('Resend: the idempotency key must be 1 to 256 characters');
      }
      calls.push(`send ${email.idempotencyKey}`);
      // A refusal sends nothing; any other failure is an answer lost after the email may have gone,
      // so it is recorded as sent, then the failure is thrown (as Resend can).
      const failure = failures.send.shift();
      if (failure?.error.definite === true && !failure.landed) throw failure.error;
      // Resend keeps a key 24 hours: the same key never sends twice.
      if (!sentKeys.has(email.idempotencyKey)) {
        sentKeys.add(email.idempotencyKey);
        sent.push(email);
      }
      if (failure !== undefined) throw failure.error;
      return { id: crypto.randomUUID() };
    },
  };

  /** One contact call: a queued failure first, then `fate` when set, else applied and answered. */
  async function perform<T>(call: FakeCall, effect: () => T): Promise<T> {
    calls.push(`${call.op} ${call.key}`);
    const queued = failures[call.op].shift();
    if (queued !== undefined) {
      if (queued.landed) effect();
      throw queued.error;
    }
    if (fake.fate === null) return effect();
    const fate = await fake.fate(call);
    if (fate.applies === 'now') {
      const result = effect();
      if (fate.answer === 'ok') return result;
      throw fate.answer;
    }
    if (fate.applies === 'later') {
      late.push(() => {
        effect();
      });
    }
    if (fate.answer === 'ok') throw new Error('fake Resend: an ok answer needs the call applied now');
    throw fate.answer;
  }

  return fake;
}

/** A refusal Resend answers with (4xx: surely nothing done) or an outage (unknown). */
export function resendRefusal(name = 'validation_error', status = 422): ResendError {
  return new ResendError('http', { status, resendName: name });
}

export function resendOutage(): ResendError {
  return new ResendError('timeout');
}

/** The caller's own deadline ended the call (a job's budget, syncNow's 5 s). */
export function resendStop(): ResendError {
  return new ResendError('aborted');
}
