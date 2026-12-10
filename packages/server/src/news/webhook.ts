/**
 * Resend's webhook (docs/email.md, D-190): what a verified event means for the consent record. Read
 * loosely, only the fields Nett needs: the type, when it happened, the contact (for an unsubscribe)
 * and the recipients (for a bounce or a complaint). Every other event is `ignored`. The addresses
 * are compared in the database and never stored.
 *
 * - contact.updated with unsubscribed true: the person unsubscribed in Resend (a Broadcast's link):
 *   a withdrawal, for whoever holds the contact's id or, failing that, its address (an out-of-date
 *   stored id still finds the person). Unsubscribed false is not consent (an operator in Resend's
 *   dashboard is not the person) and is ignored.
 * - email.bounced: a permanent bounce withdraws (the address is dead and Resend suppresses it) and
 *   is counted; a temporary one is only counted.
 * - email.complained: marked as spam: a withdrawal, counted.
 * Bounces and complaints count only for news's own mail (`from` on news.nettsavings.com): the
 * webhook also carries sign-in mail's, which never withdraw anyone from news.
 */
import { normalizeEmail } from '@nett/core/news.ts';
import { field, isJsonObject } from '../platform/json.ts';
import type { JsonObject } from '../platform/json.ts';
import { NEWS_DOMAIN } from './emails.ts';
import { isResendContactId } from './resend.ts';
import type { ResendEvent, ResendEventKind, ResendWebhookOutcome } from '../contracts-news.ts';
import type { Sql } from '../db.ts';
import { applyNewsEvent } from './system.ts';

/** Recipients read from one event: Resend sends to at most 50. */
const MAX_RECIPIENTS = 50;

function objectAt(value: JsonObject, key: string): JsonObject | null {
  const inner = field(value, key);
  return isJsonObject(inner) ? inner : null;
}

function recipients(data: JsonObject): string[] {
  const to = field(data, 'to');
  const list = Array.isArray(to) ? to.slice(0, MAX_RECIPIENTS) : [to];
  return [...new Set(list.map((e) => normalizeEmail(e)).filter((e): e is string => e !== null))];
}

/**
 * The addresses an event names: a bounce's or complaint's recipients, or the contact's own address
 * for an unsubscribe (matched when no subscriber holds the contact's id any more).
 */
function emailsOf(kind: ResendEventKind, data: JsonObject): string[] {
  if (kind === 'bounced' || kind === 'soft_bounced' || kind === 'complained') return recipients(data);
  if (kind !== 'unsubscribed') return [];
  const email = normalizeEmail(field(data, 'email'));
  return email === null ? [] : [email];
}

/**
 * Whether an email event is about news's own mail: its `from` (`Name <address>` or a bare address) is
 * on the news domain. Resend's webhook covers the whole account, so sign-in mail's bounces arrive
 * here too; they never count against news or withdraw anyone from it.
 */
function fromNews(data: JsonObject): boolean {
  const from = field(data, 'from');
  if (typeof from !== 'string') return false;
  const address = normalizeEmail(/<(?<address>[^<>]+)>\s*$/u.exec(from)?.groups?.address ?? from);
  return address !== null && address.slice(address.indexOf('@') + 1) === NEWS_DOMAIN;
}

function kindOf(type: unknown, data: JsonObject): ResendEventKind {
  if (type === 'contact.updated') return field(data, 'unsubscribed') === true ? 'unsubscribed' : 'ignored';
  if ((type === 'email.complained' || type === 'email.bounced') && !fromNews(data)) return 'ignored';
  if (type === 'email.complained') return 'complained';
  if (type === 'email.bounced') {
    const bounce = objectAt(data, 'bounce');
    return bounce !== null && field(bounce, 'type') === 'Permanent' ? 'bounced' : 'soft_bounced';
  }
  return 'ignored';
}

/**
 * A verified webhook body as an event, or null when it is not one Resend sends (no type, no data,
 * no time): the adapter answers 400. `deliveryId` is the Svix id the signature covered.
 */
export function parseResendEvent(body: unknown, deliveryId: string): ResendEvent | null {
  if (!isJsonObject(body)) return null;
  const type = field(body, 'type');
  const data = objectAt(body, 'data');
  const createdAt = field(body, 'created_at');
  if (typeof type !== 'string' || data === null || typeof createdAt !== 'string') return null;
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return null;
  const kind = kindOf(type, data);
  const id = field(data, 'id');
  const contactId = kind === 'unsubscribed' && isResendContactId(id) ? id : null;
  if (kind === 'unsubscribed' && contactId === null) return null;
  const emails = emailsOf(kind, data);
  return { deliveryId, kind, contactId, emails, at };
}

/** Applies a verified event once per delivery: what it did. Ignored events touch nothing. */
export async function applyResendEvent(
  deps: { sql: Sql; now?: () => Date },
  event: ResendEvent,
): Promise<ResendWebhookOutcome> {
  if (event.kind === 'ignored') return 'ignored';
  return applyNewsEvent(deps.sql, { ...event, kind: event.kind }, deps.now?.() ?? new Date());
}
