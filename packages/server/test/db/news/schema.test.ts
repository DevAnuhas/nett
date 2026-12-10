/**
 * The news record's database side (migration 20261210130000, D-188..D-191): who reads what, the
 * person's own consent function, one record per person when an account confirms an address that
 * subscribed in the footer, the follow-up an account's contact leaves when the account goes, and
 * the daily budget's reservation.
 *
 * Isolation: every test makes its own users and addresses and removes them; the daily counter is
 * per UTC day, so the budget's tests each own a day centuries away (kit.ts ownDay).
 */
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { one } from '../../../src/db.ts';
import type { Sql, TxSql } from '../../../src/db.ts';
import { asUser, createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { ownerTables } from '../account/account-kit.ts';
import { codeOf, outcomes } from '../platform/outcomes.ts';
import {
  address,
  bySubject,
  confirmedUser,
  consentsOf,
  emailHash,
  footerSubscriber,
  forgetAddress,
  hex64,
  forgetNewsDays,
  newsDays,
  subscriberOf,
  userWithAddress,
} from './kit.ts';

// A day no other file counts on (ownDay draws from 2200 on): its counters are removed after.
const NOW = new Date('2150-03-01T08:00:00.000Z');
const LATER = new Date('2150-03-01T09:00:00.000Z');

interface RecordAnswer {
  outcome: string;
  state: string | null;
}

async function recordMine(
  user: TestUser,
  input: { optIn: boolean; source: string; version: string | null; at?: Date },
): Promise<RecordAnswer> {
  return asUser(user, async (ctx) => {
    const [row] = await ctx.tx<RecordAnswer[]>`
      select outcome, state from nett.news_record_my_consent(${input.optIn}, ${input.source},
        ${input.version}, ${input.at ?? NOW})`;
    if (row === undefined) throw new Error('no answer');
    return row;
  });
}

/** How many news subscriber and consent rows the person sees, through RLS. */
async function newsRowsSeenBy(user: TestUser): Promise<{ subscribers: number; consents: number }> {
  return asUser(user, async (ctx) =>
    one(
      await ctx.tx<{ subscribers: number; consents: number }[]>`
        select (select count(*) from nett.news_subscribers)::int as subscribers,
               (select count(*) from nett.news_consents)::int as consents`,
    ),
  );
}

async function outcomeOf(work: Promise<unknown>): Promise<string> {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

/** A footer signup, confirmed: the subscriber it made. */
async function footerConfirmed(email: string, at: Date): Promise<string> {
  const token = hex64();
  await testSql()`
    select * from nett.news_begin_signup(${email}, ${await emailHash(email)}, ${hex64()}, ${token},
      'footer-2026-12', ${at}, ${new Date(at.getTime() + 7 * 86_400_000)}, 1000, 10, 10)`;
  const [row] = await testSql()<{ outcome: string; subscriber_id: string }[]>`
    select outcome, subscriber_id from nett.news_confirm(${token}, ${at})`;
  if (row?.outcome !== 'confirmed') throw new Error(`not confirmed: ${row?.outcome ?? 'none'}`);
  return row.subscriber_id;
}

describe('news: reading and writing the record', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function person(label: string): Promise<TestUser> {
    const user = await confirmedUser(label);
    users.push(user);
    return user;
  }

  it('lets a person read their own subscriber row and consent rows, and nobody else’s', async () => {
    const [alice, bob] = await Promise.all([person('news-rls-a'), person('news-rls-b')]);
    await recordMine(alice, { optIn: true, source: 'settings', version: 'settings-2026-12' });
    await expect(Promise.all([newsRowsSeenBy(alice), newsRowsSeenBy(bob)])).resolves.toStrictEqual([
      { subscribers: 1, consents: 1 },
      { subscribers: 0, consents: 0 },
    ]);
  });

  it('refuses the person every direct write and every system function', async () => {
    const user = await person('news-writes');
    await recordMine(user, { optIn: true, source: 'settings', version: 'settings-2026-12' });
    const asOwner = async (fn: (tx: TxSql) => Promise<unknown>): Promise<string> =>
      outcomeOf(asUser(user, async (ctx) => fn(ctx.tx)));
    await expect(
      Promise.all([
        asOwner(async (tx) => tx`update nett.news_subscribers set state = 'subscribed'`),
        asOwner(async (tx) => tx`delete from nett.news_consents`),
        asOwner(
          async (tx) => tx`
          insert into nett.news_subscribers (owner_id, state, state_at, next_sync_at, created_at)
          values (${user.userId}, 'subscribed', now(), now(), now())`,
        ),
        asOwner(async (tx) => tx`select count(*) from nett.news_pending`),
        asOwner(async (tx) => tx`select count(*) from nett.news_daily`),
        asOwner(async (tx) => tx`select nett.news_withdraw(gen_random_uuid(), now())`),
        asOwner(async (tx) => tx`select nett.news_reserve_send('tips', now(), 40)`),
        asOwner(async (tx) => tx`select * from nett.news_claim_sync(now(), 1, null)`),
        asOwner(async (tx) => tx`select nett.news_adopt_footer(${user.userId})`),
      ]),
    ).resolves.toStrictEqual(Array.from({ length: 9 }, () => '42501'));
  });

  it('grants the runtime role the system functions and no table', async () => {
    const [row] = await testSql()<{ fns: boolean; tables: boolean; internal: boolean }[]>`
      select
        (select bool_and(has_function_privilege('nett_app', f, 'execute')) from unnest(array[
          'nett.news_reserve_send(text, timestamptz, integer)',
          'nett.news_release_send(text, timestamptz)',
          'nett.news_sent_on(timestamptz)',
          'nett.news_begin_signup(text, text, text, text, text, timestamptz, timestamptz, integer, integer, integer)',
          'nett.news_abandon_signup(uuid, boolean, timestamptz)',
          'nett.news_confirm(text, timestamptz)',
          'nett.news_withdraw(uuid, timestamptz)',
          'nett.news_apply_event(text, text, text, text[], timestamptz, timestamptz)',
          'nett.news_claim_sync(timestamptz, integer, uuid)',
          'nett.news_finish_sync(uuid, bigint, text, text, uuid, timestamptz, text, jsonb, bigint, text, text[], text, boolean)',
          'nett.news_mark_property_changes(timestamptz, integer)',
          'nett.news_resend_unsubscribed(uuid, timestamptz)',
          'nett.news_fail_sync(uuid, timestamptz, text, bigint, timestamptz, boolean, text, text, text, uuid, text, boolean, timestamptz)',
          'nett.news_claim_welcome(timestamptz, integer)',
          'nett.news_welcome_still_due(uuid)',
          'nett.news_contact_held(text, uuid)',
          'nett.news_address_held(text)',
          'nett.news_contact_tombstoned(text)',
          'nett.news_tombstone_contact(text, timestamptz, uuid)',
          'nett.news_contact_deleted(text, timestamptz, uuid)',
          'nett.news_finish_welcome(uuid, boolean, timestamptz)',
          'nett.news_defer_welcome(uuid, timestamptz, boolean)',
          'nett.news_prune(timestamptz)'
        ]) f) as fns,
        (select bool_or(has_table_privilege('nett_app', t, 'select, insert, update, delete')) from unnest(array[
          'nett.news_subscribers', 'nett.news_consents', 'nett.news_pending', 'nett.news_daily',
          'nett.news_resend_events', 'nett.news_address_withdrawals', 'nett.news_contact_tombstones'
        ]) t) as tables,
        (select bool_or(has_function_privilege('nett_app', f, 'execute')) from unnest(array[
          'nett.news_record(uuid, text, text, text, text, timestamptz, boolean)',
          'nett.news_adopt_footer(uuid)',
          'nett.news_new_subscriber(uuid, text, text, timestamptz)',
          'nett.news_account_properties(uuid)',
          'nett.news_unsettle(uuid, timestamptz)',
          'nett.news_readdressed(uuid, text, text, timestamptz)',
          'nett.news_mark_unsettled(uuid, text, text, timestamptz, text, boolean, bigint)',
          'nett.news_note_push(uuid, bigint, timestamptz, text, boolean)',
          'nett.news_report_gone(uuid, text, text, text, timestamptz, text, boolean, boolean, timestamptz)',
          'nett.news_tell_address_holders(uuid, text, text, text, timestamptz, text, boolean, timestamptz, boolean)',
          'nett.news_store_contact(uuid, text, text)',
          'nett.news_keep_contact(text)',
          'nett.news_account_for(text)',
          'nett.news_record_my_consent(boolean, text, text, timestamptz)'
        ]) f) as internal`;
    expect(row).toStrictEqual({ fns: true, tables: false, internal: false });
  });

  it('records an onboarding opt-in once, makes the welcome due, and a Settings withdrawal stops it', async () => {
    const user = await person('news-mine');
    const first = await recordMine(user, { optIn: true, source: 'onboarding', version: 'onboarding-v1' });
    const again = await recordMine(user, { optIn: true, source: 'onboarding', version: 'onboarding-v1' });
    const subscribed = await subscriberOf(user.userId);
    const off = await recordMine(user, {
      optIn: false,
      source: 'settings',
      version: null,
      at: LATER,
    });
    const withdrawn = await subscriberOf(user.userId);
    expect({
      first,
      again,
      subscribed: {
        state: subscribed?.state,
        welcomeDue: subscribed?.welcome_due_at,
        revision: subscribed?.revision,
        synced: subscribed?.synced_revision,
      },
      off,
      withdrawn: {
        state: withdrawn?.state,
        welcomeDue: withdrawn?.welcome_due_at,
        revision: withdrawn?.revision,
      },
      consents: await consentsOf(withdrawn?.id),
    }).toStrictEqual({
      first: { outcome: 'recorded', state: 'subscribed' },
      again: { outcome: 'unchanged', state: 'subscribed' },
      subscribed: { state: 'subscribed', welcomeDue: NOW, revision: '2', synced: '0' },
      off: { outcome: 'recorded', state: 'withdrawn' },
      withdrawn: { state: 'withdrawn', welcomeDue: null, revision: '3' },
      consents: [
        {
          state: 'subscribed',
          source: 'onboarding',
          consent_version: 'onboarding-v1',
          reason: null,
          owner_id: user.userId,
        },
        {
          state: 'withdrawn',
          source: 'settings',
          consent_version: null,
          reason: null,
          owner_id: user.userId,
        },
      ],
    });
  });

  it('records nothing for an unconfirmed address or the demo, and a withdrawal with nothing to withdraw', async () => {
    const unconfirmed = await createTestUser('news-unconfirmed');
    users.push(unconfirmed);
    const demo = await person('news-demo');
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    const never = await person('news-never');
    await expect(
      Promise.all([
        recordMine(unconfirmed, { optIn: true, source: 'onboarding', version: 'onboarding-v1' }),
        recordMine(demo, { optIn: true, source: 'settings', version: 'settings-v1' }),
        recordMine(never, { optIn: false, source: 'onboarding', version: 'onboarding-v1' }),
        recordMine(unconfirmed, { optIn: false, source: 'settings', version: null }),
      ]),
    ).resolves.toStrictEqual([
      { outcome: 'email_unconfirmed', state: null },
      { outcome: 'demo', state: null },
      { outcome: 'unchanged', state: null },
      { outcome: 'unchanged', state: null },
    ]);
    await expect(
      Promise.all([subscriberOf(unconfirmed.userId), subscriberOf(demo.userId), subscriberOf(never.userId)]),
    ).resolves.toStrictEqual([null, null, null]);
  });

  it('refuses a source or version the record cannot hold', async () => {
    const user = await person('news-invalid');
    await expect(
      outcomes([
        recordMine(user, { optIn: true, source: 'footer', version: 'footer-v1' }),
        recordMine(user, { optIn: true, source: 'settings', version: null }),
        recordMine(user, { optIn: true, source: 'settings', version: 'Has Spaces' }),
        recordMine(user, { optIn: false, source: 'resend', version: null }),
      ]),
    ).resolves.toStrictEqual(['22023', '22023', '22023', '22023']);
  });

  it('never lets an older change undo a newer one, and a withdrawal wins a tie', async () => {
    const user = await person('news-order');
    await recordMine(user, { optIn: true, source: 'settings', version: 'settings-v1', at: LATER });
    const older = await recordMine(user, { optIn: false, source: 'settings', version: null, at: NOW });
    const tie = await recordMine(user, { optIn: false, source: 'settings', version: null, at: LATER });
    expect([older, tie]).toStrictEqual([
      { outcome: 'unchanged', state: 'subscribed' },
      { outcome: 'recorded', state: 'withdrawn' },
    ]);
  });
});

describe('news: one record per person', () => {
  const users: TestUser[] = [];
  const addresses: string[] = [];
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await deleteTestUsers(...users);
    await Promise.all(addresses.map(async (email) => forgetAddress(admin, email)));
    await forgetNewsDays(admin, [NOW]);
    await admin.end({ timeout: 5 });
  });

  it('keeps a footer address until Resend holds it, then only its hash', async () => {
    const email = address('news-footer');
    addresses.push(email);
    const id = await footerConfirmed(email, NOW);
    const row = await footerSubscriber(email);
    expect({
      id: row?.id,
      owner: row?.owner_id,
      hash: row?.email_hash,
      email: row?.email,
      state: row?.state,
      consents: await consentsOf(id),
    }).toStrictEqual({
      id,
      owner: null,
      hash: await emailHash(email),
      email,
      state: 'subscribed',
      consents: [
        {
          state: 'subscribed',
          source: 'footer',
          consent_version: 'footer-2026-12',
          reason: null,
          owner_id: null,
        },
      ],
    });
  });

  it('makes a footer subscription the account’s once an account confirms that address', async () => {
    const email = address('news-adopt');
    addresses.push(email);
    const id = await footerConfirmed(email, NOW);
    const user = await userWithAddress(email, false);
    users.push(user);
    const beforeConfirm = await subscriberOf(user.userId);
    await testSql()`update auth.users set email_confirmed_at = now() where id = ${user.userId}`;
    const adopted = await subscriberOf(user.userId);
    const consents = await consentsOf(id);
    expect({
      beforeConfirm,
      adopted: {
        id: adopted?.id,
        hash: adopted?.email_hash,
        email: adopted?.email,
        state: adopted?.state,
        revision: adopted?.revision,
      },
      footer: await footerSubscriber(email),
      consentOwners: consents.map((c) => c.owner_id),
    }).toStrictEqual({
      beforeConfirm: null,
      adopted: { id, hash: null, email: null, state: 'subscribed', revision: '3' },
      footer: null,
      consentOwners: [user.userId],
    });
  });

  it('merges a footer subscription into an account that already has a record: the later choice wins', async () => {
    const email = address('news-merge');
    addresses.push(email);
    const user = await confirmedUser('news-merge-owner');
    users.push(user);
    await recordMine(user, { optIn: false, source: 'settings', version: null });
    await recordMine(user, { optIn: true, source: 'settings', version: 'settings-v1', at: NOW });
    await recordMine(user, { optIn: false, source: 'settings', version: null, at: NOW });
    const footerId = await footerConfirmed(email, LATER);
    await testSql()`update auth.users set email = ${email} where id = ${user.userId}`;
    const merged = await subscriberOf(user.userId);
    const consents = await consentsOf(merged?.id);
    expect({
      state: merged?.state,
      stateAt: merged?.state_at,
      footer: await footerSubscriber(email),
      consents: consents.map((c) => [c.state, c.source, c.owner_id]),
      footerConsents: await consentsOf(footerId),
    }).toStrictEqual({
      state: 'subscribed',
      stateAt: LATER,
      footer: null,
      consents: [
        ['subscribed', 'settings', user.userId],
        ['withdrawn', 'settings', user.userId],
        ['subscribed', 'footer', user.userId],
      ],
      footerConsents: [],
    });
  });

  it('merges a footer row the account never absorbed on a Settings withdrawal too, and withdraws it', async () => {
    const email = address('news-withdraw-merge');
    addresses.push(email);
    const footerId = await footerConfirmed(email, NOW);
    // An account whose address was confirmed without the merge (as if the trigger had failed).
    const userId = crypto.randomUUID();
    await admin.begin(async (tx) => {
      await tx.unsafe('set local session_replication_role = replica');
      await tx`
        insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data,
                                raw_user_meta_data, created_at, updated_at)
        values (${userId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${email},
                now(), '{}', '{}', now(), now())`;
    });
    const user = { userId, email };
    users.push(user);
    const before = await footerSubscriber(email);
    const off = await recordMine(user, { optIn: false, source: 'settings', version: null, at: LATER });
    const row = await subscriberOf(userId);
    expect({
      before: before?.state,
      off,
      merged: [row?.id, row?.state],
      footer: await footerSubscriber(email),
    }).toStrictEqual({
      before: 'subscribed',
      off: { outcome: 'recorded', state: 'withdrawn' },
      merged: [footerId, 'withdrawn'],
      footer: null,
    });
  });

  it('records a footer confirmation on the account that has that confirmed address', async () => {
    const email = address('news-attach');
    addresses.push(email);
    const user = await userWithAddress(email, true);
    users.push(user);
    const id = await footerConfirmed(email, NOW);
    const row = await subscriberOf(user.userId);
    expect({ id: row?.id, state: row?.state, footer: await footerSubscriber(email) }).toStrictEqual({
      id,
      state: 'subscribed',
      footer: null,
    });
  });
});

/** A `resend_contact` follow-up for an account, just queued. */
function queued(owner: TestUser, item: string): { subject: string; attempts: number } {
  return { subject: `${owner.userId}:${item}`, attempts: 0 };
}

describe('news: what an account deletion leaves', () => {
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  it('queues every contact Nett stored for the account and each of its addresses as the account goes', async () => {
    const [withContacts, without] = await Promise.all([
      confirmedUser('news-del-contact'),
      confirmedUser('news-del-none'),
    ]);
    onTestFinished(async () => {
      await deleteTestUsers(withContacts, without);
      await admin`delete from nett.deletion_followups where kind = 'resend_contact'
        and (subject like ${`${withContacts.userId}:%`} or subject like ${`${without.userId}:%`})`;
    });
    await Promise.all([
      recordMine(withContacts, { optIn: true, source: 'settings', version: 'settings-v1' }),
      recordMine(without, { optIn: true, source: 'settings', version: 'settings-v1' }),
    ]);
    // The current contact, one a merge or an address change left for the next push to clean, and an
    // old address a push in flight may have made a contact for.
    const [current, other] = [crypto.randomUUID(), crypto.randomUUID()];
    const older = address('news-del-older');
    await admin`update nett.news_subscribers set resend_contact_id = ${current}, other_contacts = ${[other]},
      other_addresses = ${[older]} where owner_id = ${withContacts.userId}`;
    // A contact its push already removed: the tombstone names the subscriber until the account goes.
    const removed = crypto.randomUUID();
    onTestFinished(async () => {
      await admin`delete from nett.news_contact_tombstones where contact_id = ${removed}`;
    });
    await admin`insert into nett.news_contact_tombstones (contact_id, at, subscriber_id)
      select ${removed}, now(), id from nett.news_subscribers where owner_id = ${withContacts.userId}`;
    await deleteTestUsers(withContacts, without);
    const [tombstone] = await admin<{ linked: boolean }[]>`
      select subscriber_id is not null as linked from nett.news_contact_tombstones where contact_id = ${removed}`;
    const rows = await testSql()<{ subject: string; attempts: number }[]>`
      select subject, attempts from nett.deletion_followups where kind = 'resend_contact'
        and (subject like ${`${withContacts.userId}:%`} or subject like ${`${without.userId}:%`})
      order by subject`;
    expect({
      followups: [...rows],
      left: await Promise.all([subscriberOf(withContacts.userId), subscriberOf(without.userId)]),
      tombstone,
    }).toStrictEqual({
      followups: [
        queued(withContacts, current),
        queued(withContacts, other),
        queued(withContacts, withContacts.email),
        queued(withContacts, older),
        // An account without a contact still has its address queued: a push whose answer was lost
        // may have made one there.
        queued(without, without.email),
      ].toSorted(bySubject),
      left: [null, null],
      // Kept (the deletion may still be on its way), with no link to the deleted account.
      tombstone: { linked: false },
    });
  });
});

describe('news: the resend_contact follow-up', () => {
  it('holds only `<owner id>:<contact id>` or `<owner id>:<address>`, which the job can act on', async () => {
    const owner = crypto.randomUUID();
    onTestFinished(async () => {
      const admin = supabaseAdminSql();
      await admin`delete from nett.deletion_followups where kind = 'resend_contact' and subject like ${`${owner}:%`}`;
      await admin.end({ timeout: 5 });
    });
    await expect(
      outcomes([
        testSql()`select nett.queue_deletion_followup('resend_contact', ${`${owner}:contact-1`}, ${NOW})`,
        testSql()`select nett.queue_deletion_followup('resend_contact', ${`${owner}:someone@nett.test`}, ${NOW})`,
        testSql()`select nett.queue_deletion_followup('resend_contact', 'only-a-contact', ${NOW})`,
        testSql()`select nett.queue_deletion_followup('resend_contact', ${`${owner}:bad id`}, ${NOW})`,
        testSql()`select nett.queue_deletion_followup('resend_contact', ${`${owner.toUpperCase()}:contact-1`}, ${NOW})`,
        testSql()`select nett.queue_deletion_followup('resend_contact', ${`${owner}:Someone@nett.test`}, ${NOW})`,
        testSql()`select nett.queue_deletion_followup('resend_contact', ${`${owner}:some one@nett.test`}, ${NOW})`,
        testSql()`select nett.queue_deletion_followup('resend_contact', ${`${owner}:a@b@nett.test`}, ${NOW})`,
        testSql()`select nett.queue_deletion_followup('resend_contact', ${`${owner}:${'a'.repeat(250)}@nett.test`}, ${NOW})`,
      ]),
    ).resolves.toStrictEqual(['ok', 'ok', '23514', '23514', '23514', '23514', '23514', '23514', '23514']);
  });
});

describe('news: the daily budget', () => {
  const days = newsDays();

  afterAll(async () => {
    const admin = supabaseAdminSql();
    await days.forget(admin);
    await admin.end({ timeout: 5 });
  });

  it('reserves exactly the cap across kinds, even all at once, and gives a refused send back', async () => {
    const at = days.take();
    const reserve = async (kind: string): Promise<boolean> => {
      const [row] = await testSql()<
        { ok: boolean }[]
      >`select nett.news_reserve_send(${kind}, ${at}, 5) as ok`;
      return row?.ok === true;
    };
    const kinds = ['confirmations', 'welcomes', 'tips', 'confirmations', 'welcomes', 'tips', 'confirmations'];
    const first = await Promise.all(kinds.map(async (kind) => reserve(kind)));
    await testSql()`select nett.news_release_send('tips', ${at})`;
    const afterRelease = await reserve('confirmations');
    const [sentRow] = await testSql()<{ n: number }[]>`select nett.news_sent_on(${at}) as n`;
    const sent = sentRow?.n;
    expect({ granted: first.filter(Boolean).length, afterRelease, sent }).toStrictEqual({
      granted: 5,
      afterRelease: true,
      sent: 5,
    });
  });

  it('refuses an unknown kind and a negative cap', async () => {
    const at = days.take();
    await expect(
      outcomes([
        testSql()`select nett.news_reserve_send('bounces', ${at}, 5)`,
        testSql()`select nett.news_reserve_send('confirmations', ${at}, -1)`,
        testSql()`select nett.news_release_send('complaints', ${at})`,
      ]),
    ).resolves.toStrictEqual(['22023', '22023', '22023']);
  });
});

/** Every news table a person owns (it has an owner_id), from the catalog. */
async function ownedNewsTables(): Promise<string[]> {
  const tables = await ownerTables();
  return tables.filter((t) => t.startsWith('news_'));
}

describe('news: Start over', () => {
  it('keeps every news table a person owns: consent is their choice, not workspace data', async () => {
    const owned = await ownedNewsTables();
    const { kept } = one(await testSql()<{ kept: string[] }[]>`select nett.workspace_kept_tables() as kept`);
    // Not vacuous: the record's two tables are found, and a later migration that drops either from
    // the kept list (or adds an owned news table without keeping it) fails here.
    expect({ owned, missing: owned.filter((t) => !kept.includes(t)) }).toStrictEqual({
      owned: ['news_consents', 'news_subscribers'],
      missing: [],
    });
  });
});
