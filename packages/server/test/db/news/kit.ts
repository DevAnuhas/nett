/**
 * Shared helpers for the news DB tests (docs/email.md, D-188..D-191). No module-level mutable state;
 * synthetic addresses only (`@nett.test`, never a real domain someone could own).
 */
import type { Sql } from '../../../src/db.ts';
import type { NewsDeps } from '../../../src/news/deps.ts';
import type { NewsLinks } from '../../../src/news/emails.ts';
import { sha256Hex } from '../../../src/platform/tokens.ts';
import type { FakeResend } from '../../support/resend-fake.ts';
import { createTestUser, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** A synthetic address no other test uses. */
export function address(label: string): string {
  return `${label}-${crypto.randomUUID().slice(0, 8)}@nett.test`;
}

/** Orders rows by their `subject`, as a follow-up listing compares them. */
export function bySubject(a: { subject: string }, b: { subject: string }): number {
  if (a.subject === b.subject) return 0;
  return a.subject < b.subject ? -1 : 1;
}

/** 64 random hex characters: a token hash or an IP key no other test uses. */
export function hex64(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The SHA-256 of a lowercase address, as nett.news_email_hash and @nett/core news.ts make it. */
export async function emailHash(email: string): Promise<string> {
  return sha256Hex(email.toLowerCase());
}

/**
 * A moment in a UTC day no other test uses, `offsetMs` into it: the daily counter is per day, so a
 * cap test owns its day. Days are drawn from years 2200 to 2999.
 */
export function ownDay(offsetMs = 12 * HOUR): Date {
  const day = Math.floor(Math.random() * 292_000);
  return new Date(Date.UTC(2200, 0, 1) + day * DAY + offsetMs);
}

/** A test user whose address Auth has confirmed (as Apple, Google and the email code do). */
export async function confirmedUser(label: string): Promise<TestUser> {
  const user = await createTestUser(label);
  await testSql()`update auth.users set email_confirmed_at = now() where id = ${user.userId}`;
  return user;
}

export interface SubscriberRow {
  id: string;
  owner_id: string | null;
  email_hash: string | null;
  email: string | null;
  state: 'subscribed' | 'withdrawn';
  state_at: Date;
  resend_contact_id: string | null;
  revision: string;
  synced_revision: string;
  welcome_due_at: Date | null;
  welcome_sent_at: Date | null;
}

export interface ConsentRow {
  state: string;
  source: string;
  consent_version: string | null;
  reason: string | null;
  owner_id: string | null;
}

/** The account's subscriber row, read past RLS, or null. */
export async function subscriberOf(ownerId: string): Promise<SubscriberRow | null> {
  const [row] = await testSql()<SubscriberRow[]>`
    select id, owner_id, email_hash, email, state, state_at, resend_contact_id, revision::text,
           synced_revision::text, welcome_due_at, welcome_sent_at
    from nett.news_subscribers where owner_id = ${ownerId}`;
  return row ?? null;
}

/** The footer subscriber of an address, read past RLS, or null. */
export async function footerSubscriber(email: string): Promise<SubscriberRow | null> {
  const [row] = await testSql()<SubscriberRow[]>`
    select id, owner_id, email_hash, email, state, state_at, resend_contact_id, revision::text,
           synced_revision::text, welcome_due_at, welcome_sent_at
    from nett.news_subscribers where email_hash = ${await emailHash(email)}`;
  return row ?? null;
}

/** A subscriber's consent rows, oldest first, read past RLS (none for no subscriber). */
export async function consentsOf(subscriberId: string | null | undefined): Promise<ConsentRow[]> {
  if (subscriberId === null || subscriberId === undefined) return [];
  return [
    ...(await testSql()<ConsentRow[]>`
      select state, source, consent_version, reason, owner_id from nett.news_consents
      where subscriber_id = ${subscriberId} order by at, id`),
  ];
}

/**
 * Deletes what an address left that no account owns: its pending signups and its footer subscriber
 * (with its consent rows). Through `admin` (supabaseAdminSql): only the system path writes them.
 */
export async function forgetAddress(admin: Sql, email: string): Promise<void> {
  const hash = await emailHash(email);
  await admin`delete from nett.news_pending where email_hash = ${hash}`;
  await admin`delete from nett.news_subscribers where email_hash = ${hash}`;
}

/** Creates a user whose auth address is `email`, confirmed or not. */
export async function userWithAddress(email: string, confirmed: boolean): Promise<TestUser> {
  const userId = crypto.randomUUID();
  await testSql()`
    insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data,
                            raw_user_meta_data, created_at, updated_at)
    values (${userId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${email},
            ${confirmed ? new Date() : null}, '{}', '{}', now(), now())`;
  return { userId, email };
}

export const TOKEN_SECRET = 'test-news-token-secret-0123456789abcdef';

export const LINKS: NewsLinks = {
  site: 'https://nettsavings.com',
  app: 'https://app.nettsavings.com',
  functionUrl: 'https://sample.supabase.test/functions/v1/news',
};

/** The `news` function's deps for a test: the test pool, a fake Resend, a fixed clock. */
export function newsDeps(resend: FakeResend, opts: { now: () => Date; cap?: number; sql?: Sql }): NewsDeps {
  return {
    sql: opts.sql ?? testSql(),
    resend,
    tokenSecret: TOKEN_SECRET,
    dailyCap: opts.cap ?? 40,
    links: LINKS,
    now: opts.now,
  };
}

/** The confirmation token in the last email sent to `to` (from its confirm link). */
export function tokenSentTo(resend: FakeResend, to: string): string {
  const email = resend.sent.findLast((e) => e.to === to);
  const match = /\/news\/confirm\?t=(?<token>[A-Za-z0-9_-]{43})/u.exec(email?.text ?? '');
  const token = match?.groups?.token;
  if (token === undefined) throw new Error(`no confirmation sent to ${to}`);
  return token;
}

/**
 * A random IPv6 documentation address (2001:db8::/32) in a /64 of its own (the per-IP limit keys
 * IPv6 by its /64), so each test has its own per-IP count.
 */
export function testIp(): string {
  const [a = 0, b = 0, c = 0] = crypto.getRandomValues(new Uint16Array(3));
  return `2001:db8:${a.toString(16)}:${b.toString(16)}::${c.toString(16)}`;
}

/**
 * The UTC days a describe block's counters live on (nett.news_daily), so its afterAll can remove them:
 * each block makes its own (no state shared between files). `take` is ownDay, remembered.
 */
export function newsDays(): {
  take: (offsetMs?: number) => Date;
  also: (at: Date) => Date;
  forget: (admin: Sql) => Promise<void>;
} {
  const taken: Date[] = [];
  return {
    take: (offsetMs) => {
      const day = ownDay(offsetMs);
      taken.push(day);
      return day;
    },
    /** Remembers a moment the block derived from its own day (the next day, say), and returns it. */
    also: (at) => {
      taken.push(at);
      return at;
    },
    forget: async (admin) => forgetNewsDays(admin, taken),
  };
}

/** Removes the counters of these UTC days (a block's own far-off days, or its fixed one). */
export async function forgetNewsDays(admin: Sql, days: readonly Date[]): Promise<void> {
  const dates = days.map((d) => d.toISOString().slice(0, 10));
  await admin`delete from nett.news_daily where day = any(${dates}::date[])`;
}

/** Removes the webhook deliveries a file applied: its ids all start with `prefix`. */
export async function forgetDeliveries(admin: Sql, prefix: string): Promise<void> {
  await admin`delete from nett.news_resend_events where id like ${`${prefix}%`}`;
}
