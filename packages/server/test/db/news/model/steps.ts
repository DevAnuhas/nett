/**
 * The news sync's model test, part 2: the steps a history is made of, each run on a world
 * (world.ts). Every step that reaches Resend starts a flow that parks on its Resend calls until a
 * `release` step (or a client giving up) decides them.
 */
import { unsubscribedByPerson } from '@nett/core/news.ts';
import { newsJobs } from '../../../../src/news/jobs.ts';
import { confirm, subscribeFromFooter, unsubscribeOneClick } from '../../../../src/news/footer.ts';
import { syncSubscriber } from '../../../../src/news/sync.ts';
import { claimNewsContacts } from '../../../../src/news/system.ts';
import { unsubscribeToken } from '../../../../src/news/tokens.ts';
import type { FakeCall } from '../../../support/resend-fake.ts';
import { at } from '../jobs-kit.ts';
import { TOKEN_SECRET, emailHash, tokenSentTo } from '../kit.ts';
import { STEP_MS, deliver, newsDepsOf, now, release, settle, startFlow, timePasses } from './world.ts';
import type { Person, Step, World } from './world.ts';

/** The subscriber row for a person's account, or for one of their footer addresses. */
async function rowOf(world: World, person: Person, footer: boolean): Promise<string | null> {
  const hashes = await Promise.all(person.addresses.map(async (a) => emailHash(a)));
  const [row] = footer
    ? await world.tx<{ id: string }[]>`
        select id from nett.news_subscribers where email_hash = any(${hashes}) order by email_hash limit 1`
    : await world.tx<
        { id: string }[]
      >`select id from nett.news_subscribers where owner_id = ${person.userId}`;
  return row?.id ?? null;
}

/** The person's own choice, from onboarding's save or Settings (every other step alternates). */
async function asPerson(world: World, person: Person, optIn: boolean): Promise<string> {
  await world.tx`select set_config('request.jwt.claim.sub', ${person.userId}, true)`;
  const source = world.log.length % 2 === 0 ? 'onboarding' : 'settings';
  const [row] = await world.tx<{ outcome: string }[]>`
    select outcome from nett.news_record_my_consent(${optIn}, ${source}, ${`${source}-v1`}, ${now(world)})`;
  await world.tx`select set_config('request.jwt.claim.sub', '', true)`;
  return row?.outcome ?? 'none';
}

/**
 * When Nett last surely held this contact subscribed, as it would decide now (unsubscribedByPerson
 * on a row storing it), or null when it could not tell this unsubscribe at Resend apart: none of its
 * rows could, or a call of Nett's own that changes the contact is still on its way (an unsubscribe
 * that may land after it, or a subscribe that may undo it).
 */
async function confirmedBefore(world: World, email: string, contactId: string): Promise<Date | null> {
  const changes = (call: FakeCall): boolean =>
    ((call.op === 'unsubscribe-email' || call.op === 'upsert') && call.key === email) ||
    (call.op === 'update' && call.key === contactId);
  if (world.parked.some((p) => changes(p.call)) || world.lateEffects.some((l) => changes(l.call))) {
    return null;
  }
  const rows = await world.tx<
    {
      stored: boolean;
      confirmed_epoch: string | null;
      doubt_epoch: string | null;
      confirmed_at: Date | null;
      checked_at: Date | null;
    }[]
  >`
    select resend_contact_id = ${contactId} as stored, confirmed_epoch::text as confirmed_epoch,
           doubt_epoch::text as doubt_epoch, confirmed_at, checked_at
    from nett.news_subscribers
    where resend_contact_id = ${contactId} or ${contactId} = any(checked_contacts)`;
  const sure = rows.flatMap((r) => {
    if (!r.stored) return r.checked_at === null ? [] : [r.checked_at];
    const known = unsubscribedByPerson({ confirmedEpoch: r.confirmed_epoch, doubtEpoch: r.doubt_epoch });
    return known && r.confirmed_at !== null ? [r.confirmed_at] : [];
  });
  return sure.toSorted((a, b) => b.getTime() - a.getTime())[0] ?? null;
}

/** The records an unsubscribe of this contact at Resend is about, by their latest consent row. */
async function subjectsOf(world: World, email: string, contactId: string): Promise<string[]> {
  const rows = await world.tx<{ consent: string | null }[]>`
    select (select c.id::text from nett.news_consents c where c.subscriber_id = s.id
            order by c.at desc, c.id desc limit 1) as consent
    from nett.news_subscribers s left join auth.users u on u.id = s.owner_id
    where s.resend_contact_id = ${contactId} or ${contactId} = any(s.other_contacts)
       or s.email_hash = ${await emailHash(email)} or lower(u.email) = ${email}`;
  return rows.flatMap((r) => (r.consent === null ? [] : [r.consent]));
}

/** The person a step names, with a live account, or why there is none. */
function liveAccount(world: World, index: number): Person | 'no account' {
  const person = world.persons[index];
  return person?.account === 'live' ? person : 'no account';
}

async function choose(world: World, index: number, optIn: boolean): Promise<string> {
  const person = liveAccount(world, index);
  const label = optIn ? 'optIn' : 'optOut';
  if (person === 'no account') return `${label}: no account`;
  return `${label}: ${await asPerson(world, person, optIn)}`;
}

async function readdress(world: World, index: number): Promise<string> {
  const person = liveAccount(world, index);
  if (person === 'no account') return 'readdress: no account';
  person.current = person.current === 0 ? 1 : 0;
  const email = person.addresses[person.current];
  await world.tx`update auth.users set email = ${email}, email_confirmed_at = ${now(world)} where id = ${person.userId}`;
  return `readdress: to ${email}`;
}

async function deleteAccount(world: World, index: number): Promise<string> {
  const person = liveAccount(world, index);
  if (person === 'no account') return 'deleteAccount: no account';
  person.account = 'deleted';
  await world.tx`delete from auth.users where id = ${person.userId}`;
  // The deletion's triggers stamp the follow-ups with now(): onto the model's clock, the address
  // ones 2 minutes on as the trigger queues them.
  const later = at(world.ms + 2 * 60_000);
  await world.tx`update nett.deletion_followups
    set created_at = case when subject like '%@%' then ${later}::timestamptz else ${now(world)}::timestamptz end,
        next_attempt_at = case when subject like '%@%' then ${later}::timestamptz else ${now(world)}::timestamptz end
    where kind = 'resend_contact' and subject like ${`${person.userId}:%`}`;
  return 'deleteAccount';
}

async function footerSignup(world: World, step: Extract<Step, { do: 'footer' }>): Promise<string> {
  const email = world.persons[step.person]?.addresses[step.address] ?? '';
  const deps = newsDepsOf(world);
  const answer = await subscribeFromFooter(deps, {
    email,
    source: 'footer',
    consentVersion: 'footer-v1',
    ip: `198.51.100.${String((world.log.length % 250) + 1)}`,
  });
  if (answer !== 'sent') return `footer ${email}: ${answer}`;
  const token = tokenSentTo(world.resend, email);
  startFlow(world, `confirm ${email}`, async () => confirm(deps, token));
  await settle(world);
  return `footer ${email}: confirming`;
}

/** The row a one-click or a push names: the person's account's, or their footer address's. */
async function rowNamed(world: World, step: { person: number; footer: boolean }): Promise<string | null> {
  const person = world.persons[step.person];
  return person === undefined ? null : rowOf(world, person, step.footer);
}

async function oneClick(world: World, step: Extract<Step, { do: 'oneClick' }>): Promise<string> {
  const id = await rowNamed(world, step);
  if (id === null) return 'oneClick: no row';
  const deps = newsDepsOf(world);
  const token = await unsubscribeToken(TOKEN_SECRET, id);
  startFlow(world, `oneClick ${id}`, async () => unsubscribeOneClick(deps, token));
  await settle(world);
  return `oneClick ${step.footer ? 'footer' : 'account'}`;
}

async function push(world: World, step: Extract<Step, { do: 'push' }>): Promise<string> {
  const id = await rowNamed(world, step);
  if (id === null) return 'push: no row';
  const [row] = await claimNewsContacts(world.sql, now(world), 1, id);
  if (row === undefined) return 'push: not due';
  const deps = newsDepsOf(world);
  const { signal } = new AbortController();
  startFlow(world, `push ${id}`, async () =>
    syncSubscriber(deps, row, { now: now(world), signal, currentTime: () => now(world) }),
  );
  await settle(world);
  return `push ${step.footer ? 'footer' : 'account'}`;
}

async function runJob(world: World, name: 'news.sync_contacts' | 'news.resend_deletions'): Promise<string> {
  const job = newsJobs(newsDepsOf(world)).find((j) => j.name === name);
  const started = now(world);
  const { signal } = new AbortController();
  startFlow(world, name, async () =>
    job?.run({ sql: world.sql, now: started, currentTime: () => now(world), hasTime: () => true, signal }),
  );
  await settle(world);
  return name;
}

async function unsubscribeAtResend(
  world: World,
  step: Extract<Step, { do: 'resendUnsubscribe' }>,
): Promise<string> {
  const email = world.persons[step.person]?.addresses[step.address] ?? '';
  const contact = world.resend.contactFor(email);
  if (contact === undefined || contact.unsubscribed) {
    return `resendUnsubscribe ${email}: not subscribed there`;
  }
  world.resend.contacts.set(contact.id, { ...contact, unsubscribed: true });
  const act = {
    email,
    at: now(world),
    delivery: step.delivery,
    confirmedAt: await confirmedBefore(world, email, contact.id),
    subjects: await subjectsOf(world, email, contact.id),
  };
  world.resendActs.push(act);
  const hook = { email, contactId: contact.id, at: act.at };
  if (step.delivery === 'onTime') await deliver(world, hook);
  if (step.delivery === 'late') world.lateWebhooks.push(hook);
  return `resendUnsubscribe ${email}: webhook ${step.delivery}`;
}

async function deliverLate(world: World): Promise<string> {
  const hook = world.lateWebhooks.shift();
  if (hook === undefined) return 'deliverLate: nothing';
  await deliver(world, hook);
  return `deliverLate ${hook.email}`;
}

async function stepOnce(world: World, step: Step): Promise<string> {
  switch (step.do) {
    case 'optIn':
    case 'optOut': {
      return choose(world, step.person, step.do === 'optIn');
    }
    case 'readdress': {
      return readdress(world, step.person);
    }
    case 'deleteAccount': {
      return deleteAccount(world, step.person);
    }
    case 'footer': {
      return footerSignup(world, step);
    }
    case 'oneClick': {
      return oneClick(world, step);
    }
    case 'push': {
      return push(world, step);
    }
    case 'job': {
      return runJob(world, 'news.sync_contacts');
    }
    case 'deletions': {
      return runJob(world, 'news.resend_deletions');
    }
    case 'resendUnsubscribe': {
      return unsubscribeAtResend(world, step);
    }
    case 'deliverLate': {
      return deliverLate(world);
    }
    case 'release': {
      return release(world, step.index, step.fate);
    }
    default: {
      throw new TypeError('unknown step');
    }
  }
}

/** Runs one step: the clock moves a step on, what it brings happens, then the step. A line for the log. */
export async function runStep(world: World, step: Step): Promise<string> {
  world.ms += STEP_MS;
  const passed = await timePasses(world);
  const line = await stepOnce(world, step);
  return passed.length === 0 ? line : `${passed.join('; ')}; ${line}`;
}
