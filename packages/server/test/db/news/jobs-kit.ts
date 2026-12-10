/**
 * Helpers for the news jobs' DB tests (jobs.test.ts, sync.test.ts): a clock in 1990, the jobs run on
 * a rolled-back transaction, and subscribers written straight into the table. See jobs.test.ts for
 * why the era and the transaction keep these tests apart from every other file's rows.
 */
import type { Sql, TxSql } from '../../../src/db.ts';
import type { JobResult } from '../../../src/jobs/runner.ts';
import { newsJobs } from '../../../src/news/jobs.ts';
import type { NewsJobDeps } from '../../../src/news/jobs.ts';
import type { ResendPort } from '../../../src/news/resend.ts';
import { claimNewsContacts, claimNewsWelcomes } from '../../../src/news/system.ts';
import type { NewsContactRow, NewsWelcomeRow } from '../../../src/news/system.ts';
import { LINKS, TOKEN_SECRET, emailHash } from './kit.ts';

export const ERA = new Date('1990-03-01T00:00:00.000Z');

export function at(ms: number): Date {
  return new Date(ERA.getTime() + ms);
}

export function jobDeps(resend: ResendPort, cap = 40): NewsJobDeps {
  return { resend, tokenSecret: TOKEN_SECRET, dailyCap: cap, links: LINKS };
}

/** Runs one news job on the transaction, as the runner would, with all its budget left. */
export async function runJob(
  tx: TxSql,
  deps: NewsJobDeps | null,
  name: string,
  now: Date,
): Promise<JobResult> {
  const job = newsJobs(deps).find((j) => j.name === name);
  if (job === undefined) throw new Error(`no job ${name}`);
  return job.run({ sql: poolOf(tx), now, hasTime: () => true, signal: new AbortController().signal });
}

/** The unsubscribe token in an email's one-click header. */
export function oneClickToken(headers: Record<string, string> | undefined): string {
  const match = /u=(?<token>[^>]+)>/u.exec(headers?.['List-Unsubscribe'] ?? '');
  return match?.groups?.token ?? '';
}

export interface Subscriber {
  ownerId?: string;
  email?: string;
  state?: 'subscribed' | 'withdrawn';
  contactId?: string;
  contactEmail?: string;
  welcomeDue?: Date;
  /** What Resend was last told (default: nothing yet). */
  syncedState?: 'subscribed' | 'withdrawn';
  syncedProperties?: { banks: string[]; setup: string[] };
  /** Nothing pending for Resend (default: a change is due). */
  synced?: boolean;
  /** The person's latest subscribe (default: none recorded). */
  subscribedAt?: Date;
  /**
   * When a push surely had the stored contact subscribed, after the person's latest subscribe and
   * Nett's own last unsubscribe (default: never known).
   */
  confirmedAt?: Date;
}

/** A subscriber written straight into the table (as the system path leaves one), due at ERA. */
export async function subscriber(tx: TxSql, s: Subscriber): Promise<string> {
  const emailKey = s.ownerId === undefined && s.email !== undefined ? await emailHash(s.email) : null;
  const contactHash = s.contactEmail === undefined ? null : await emailHash(s.contactEmail);
  const properties = s.syncedProperties === undefined ? null : tx.json(s.syncedProperties);
  const [row] = await tx<{ id: string }[]>`
    insert into nett.news_subscribers (owner_id, email_hash, email, state, state_at, resend_contact_id,
      contact_email_hash, revision, synced_revision, next_sync_at, welcome_due_at, welcome_first_due_at,
      created_at, synced_state, synced_properties, subscribed_at, confirmed_at, confirmed_epoch)
    values (${s.ownerId ?? null}, ${emailKey}, ${s.ownerId === undefined ? (s.email ?? null) : null},
      ${s.state ?? 'subscribed'}, ${ERA}, ${s.contactId ?? null}, ${contactHash}, 2,
      ${s.synced === true ? 2 : 1}, ${ERA}, ${s.welcomeDue ?? null}, ${s.welcomeDue ?? null}, ${ERA},
      ${s.syncedState ?? null},
      ${properties}::jsonb, ${s.subscribedAt ?? null}, ${s.confirmedAt ?? null},
      ${s.confirmedAt === undefined ? null : 0})
    returning id`;
  if (row === undefined) throw new Error('no subscriber');
  return row.id;
}

export interface SubscriberState {
  state: string;
  email: string | null;
  resend_contact_id: string | null;
  synced: boolean;
  sync_attempts: number;
  sync_error: string | null;
  next_sync_at: Date;
  welcome_sent_at: Date | null;
  welcome_due_at: Date | null;
  welcome_attempts: number;
}

export async function stateOf(tx: TxSql, id: string): Promise<SubscriberState | null> {
  const [row] = await tx<SubscriberState[]>`
    select state, email, resend_contact_id, synced_revision = revision as synced, sync_attempts,
           sync_error, next_sync_at, welcome_sent_at, welcome_due_at, welcome_attempts
    from nett.news_subscribers where id = ${id}`;
  return row ?? null;
}

export async function followupsOf(
  tx: TxSql,
  owner: string,
): Promise<{ subject: string; attempts: number; given_up: boolean }[]> {
  return [
    ...(await tx<{ subject: string; attempts: number; given_up: boolean }[]>`
      select subject, attempts, given_up_at is not null as given_up from nett.deletion_followups
      where kind = 'resend_contact' and subject like ${`${owner}:%`} order by subject`),
  ];
}

/** The jobs' pool: the rolled-back transaction. */
export function poolOf(tx: TxSql): Sql {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the jobs run their queries on the rolled-back transaction
  return tx as unknown as Sql;
}

/** Claims the one subscriber, as a sync would; the test needs the claim. */
export async function claimOne(tx: TxSql, now: Date, id: string): Promise<NewsContactRow> {
  const [row] = await claimNewsContacts(poolOf(tx), now, 1, id);
  if (row === undefined) throw new Error('the subscriber was not due');
  return row;
}

/** Claims the one welcome due, as the job would; the test needs the claim. */
export async function claimOneWelcome(tx: TxSql, now: Date): Promise<NewsWelcomeRow> {
  const [row] = await claimNewsWelcomes(poolOf(tx), now, 10);
  if (row === undefined) throw new Error('no welcome was due');
  return row;
}
