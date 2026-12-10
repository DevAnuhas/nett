/**
 * The news sync's model test, part 3: quiescence and the invariants (docs/email.md "The sync's
 * contract"). After a history: every flow is answered, late effects and webhooks land, then the
 * hourly job and the deletion follow-ups run a day apart, failure-free, until nothing is due (more
 * than ROUNDS is a livelock). Then, for every person and address:
 *
 * 1. Resend's subscribed flag for a row's address equals the row's state. The one allowed lag: the
 *    person unsubscribed at Resend and the webhook was lost, so Nett may still say subscribed while
 *    Resend (stricter) says unsubscribed.
 * 2. No subscribed contact exists for an address no subscribed row holds (a withdrawn or deleted
 *    person's, an old address's).
 * 3. Nett never re-subscribed someone whose last act was an unsubscribe at Resend: neither the
 *    address's contact nor, for each record the act was about (every subscriber that stored the
 *    contact or had the address then, followed through merges and address changes), the contact for
 *    the record's address now, is subscribed unless the record has a later subscribe by the person.
 *    The one exception is docs/email.md's one gap: the webhook was lost, and Nett could not tell the
 *    act apart: a call of its own was still on its way (an unsubscribe that may land after it, or a
 *    subscribe that may undo it), or no sure confirmation of the contact came after a subscribe in
 *    the record.
 * 4. A deleted account leaves no contact at Resend for an address no live row holds.
 */
import { newsJobs } from '../../../../src/news/jobs.ts';
import { drain, newsDepsOf } from './world.ts';
import type { World } from './world.ts';

const DAY = 86_400_000;
export const ROUNDS = 12;

/** Every flow answered, then daily failure-free runs until nothing is due; a message when that fails. */
export async function quiesce(world: World): Promise<string | null> {
  const stuck = await drain(world);
  if (stuck !== null) return stuck;
  const jobs = newsJobs(newsDepsOf(world));
  for (let round = 0; round < ROUNDS; round += 1) {
    world.ms += DAY;
    const ctx = {
      sql: world.sql,
      now: new Date(Date.UTC(1990, 2, 1) + world.ms),
      hasTime: () => true,
      signal: new AbortController().signal,
    };
    // oxlint-disable-next-line no-await-in-loop -- one daily run after another
    const results = await Promise.all(
      ['news.sync_contacts', 'news.resend_deletions'].map(async (name) =>
        jobs.find((j) => j.name === name)?.run(ctx),
      ),
    );
    if (results.every((r) => r?.counts.claimed === 0)) return null;
  }
  return `livelock: still due after ${String(ROUNDS)} daily runs`;
}

interface LiveRow {
  id: string;
  owner_id: string | null;
  email_hash: string | null;
  state: 'subscribed' | 'withdrawn';
}

/**
 * This world's live rows (its people's accounts and footer rows for its addresses; never another
 * test file's), each with its address now: an account's from Auth, a footer row's from its hash.
 */
async function rowsWithAddresses(world: World): Promise<(LiveRow & { email: string })[]> {
  const owners = world.persons.map((p) => p.userId);
  const hashes = [...world.byHash.keys()];
  const rows = await world.tx<(LiveRow & { account_email: string | null })[]>`
    select s.id, s.owner_id, s.email_hash, s.state, lower(u.email) as account_email
    from nett.news_subscribers s left join auth.users u on u.id = s.owner_id
    where s.owner_id = any(${owners}::uuid[]) or s.email_hash = any(${hashes})`;
  return rows.flatMap((r) => {
    const email = r.account_email ?? (r.email_hash === null ? undefined : world.byHash.get(r.email_hash));
    return email === undefined ? [] : [{ ...r, email }];
  });
}

/** Whether docs/email.md's one gap covers this act, given the subscribes in the record that ends up holding the address. */
function inTheGap(act: World['resendActs'][number], subscribes: readonly Date[]): boolean {
  if (act.delivery !== 'lost') return false;
  const { confirmedAt } = act;
  if (confirmedAt === null) return true;
  return subscribes.some((s) => s < act.at && s > confirmedAt);
}

/** The person's own subscribes in a row's consent record, by time. */
async function subscribesOf(world: World, id: string): Promise<Date[]> {
  const rows = await world.tx<{ at: Date }[]>`
    select at from nett.news_consents
    where subscriber_id = ${id} and state = 'subscribed' and source in ('footer', 'onboarding', 'settings')`;
  return rows.map((r) => r.at);
}

/** The live record holding a consent row now, with its address now. */
async function recordOf(
  world: World,
  consentId: string,
): Promise<{ id: string; state: string; email: string | undefined } | null> {
  const [row] = await world.tx<
    { id: string; state: string; email_hash: string | null; account_email: string | null }[]
  >`
    select s.id, s.state, s.email_hash, lower(u.email) as account_email
    from nett.news_consents c join nett.news_subscribers s on s.id = c.subscriber_id
    left join auth.users u on u.id = s.owner_id
    where c.id = ${consentId}::bigint`;
  if (row === undefined) return null;
  const email = row.account_email ?? (row.email_hash === null ? undefined : world.byHash.get(row.email_hash));
  return { id: row.id, state: row.state, email };
}

/** Invariant 3 for one act: the records it was about, each as it is now. */
async function resubscribedAfter(world: World, act: World['resendActs'][number]): Promise<string[]> {
  const found: string[] = [];
  for (const consent of act.subjects) {
    // oxlint-disable-next-line no-await-in-loop -- a few records per act
    const record = await recordOf(world, consent);
    if (record?.state !== 'subscribed' || record.email === undefined) continue;
    const contact = world.resend.contactFor(record.email);
    if (contact === undefined || contact.unsubscribed) continue;
    // oxlint-disable-next-line no-await-in-loop -- see above
    const subscribes = await subscribesOf(world, record.id);
    if (!subscribes.some((s) => s > act.at) && !inTheGap(act, subscribes)) {
      found.push(`3: ${record.email} re-subscribed after the person unsubscribed ${act.email} at Resend`);
    }
  }
  return found;
}

type Row = LiveRow & { email: string };

/** Invariant 1: Resend's flag for each row's address equals the row's state (but the one lag). */
function flagsDiffer(world: World, rows: readonly Row[]): string[] {
  return rows.flatMap((row) => {
    const contact = world.resend.contactFor(row.email);
    const subscribedThere = contact !== undefined && !contact.unsubscribed;
    const lostUnsubscribe = world.resendActs.some((a) => a.email === row.email && a.delivery === 'lost');
    if (row.state === 'withdrawn' && subscribedThere) {
      return [`1: ${row.email} withdrawn, subscribed at Resend`];
    }
    if (row.state === 'subscribed' && !subscribedThere && !lostUnsubscribe) {
      return [
        `1: ${row.email} subscribed, ${contact === undefined ? 'no contact' : 'unsubscribed'} at Resend`,
      ];
    }
    return [];
  });
}

/** Invariant 2: no subscribed contact for an address no subscribed row holds. */
function strayContacts(world: World, rows: readonly Row[]): string[] {
  return [...world.resend.contacts.values()]
    .filter((c) => !c.unsubscribed)
    .filter((c) => !rows.some((r) => r.state === 'subscribed' && r.email === c.email))
    .map((c) => `2: ${c.email} subscribed at Resend, no subscribed row holds it`);
}

/** Invariant 3 by address: the row holding the act's address now has a later subscribe, or the gap. */
async function resubscribedAtAddress(world: World, rows: readonly Row[]): Promise<string[]> {
  const found: string[] = [];
  for (const act of world.resendActs) {
    const contact = world.resend.contactFor(act.email);
    const row = rows.find((r) => r.email === act.email);
    if (contact === undefined || contact.unsubscribed || row === undefined) continue;
    // oxlint-disable-next-line no-await-in-loop -- a few acts per history
    const subscribes = await subscribesOf(world, row.id);
    if (!subscribes.some((s) => s > act.at) && !inTheGap(act, subscribes)) {
      found.push(`3: ${act.email} re-subscribed after the person unsubscribed at Resend`);
    }
  }
  return found;
}

/** Invariant 4: a deleted account leaves no contact for an address no live row holds. */
function leftBehind(world: World, rows: readonly Row[]): string[] {
  return world.persons
    .filter((p) => p.account === 'deleted')
    .flatMap((p) => p.addresses)
    .filter((email) => !rows.some((r) => r.email === email) && world.resend.contactFor(email) !== undefined)
    .map((email) => `4: ${email} left at Resend after its account went`);
}

/** What breaks the contract after quiescence; empty when nothing does. */
export async function violations(world: World): Promise<string[]> {
  const rows = await rowsWithAddresses(world);
  const byRecord: string[] = [];
  for (const act of world.resendActs) {
    // oxlint-disable-next-line no-await-in-loop -- a few acts per history
    byRecord.push(...(await resubscribedAfter(world, act)));
  }
  return [
    ...flagsDiffer(world, rows),
    ...strayContacts(world, rows),
    ...(await resubscribedAtAddress(world, rows)),
    ...byRecord,
    ...leftBehind(world, rows),
    ...world.errors.map((e) => `error: ${e}`),
  ];
}
