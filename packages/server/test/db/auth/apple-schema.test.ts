/**
 * Sign in with Apple's tables and system functions (migration 20261210150000,
 * docs/sign-in-providers.md §3-5): sealed refresh tokens kept per owner and client id on the system
 * path only, queued as `apple_token` follow-ups before an account goes, kept through Start over;
 * and the expiry of Nett's own signing secrets, which only admins read. Every test makes its own
 * users; envelopes here are synthetic (shape only: sealing has its own tests).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { deferDeletionFollowup, keepAppleToken, queueAppleTokenFollowups } from '../../../src/system.ts';
import { resetWorkspace, startOverList } from '../../../src/workspace.ts';
import { inRollback } from '../billing/kit.ts';
import { asUser, createTestUser, deleteTestUsers, supabaseAdminSql, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { outcomes } from '../platform/outcomes.ts';
import { APP, WEB, cleanUp, followupsOf, randomBase64Url, tokensOf } from './kit.ts';

const DAY = 86_400_000;
/** Far from every job test's clock and from now: these follow-ups are never due for a claim. */
const QUEUED_AT = new Date('2098-05-01T00:00:00.000Z');

/** A synthetic envelope in the v1 shape: a 65-byte point, a 12-byte IV, a sealed token. */
function envelope(tag = crypto.randomUUID().replaceAll('-', '')): string {
  return `v1.20261210-0a1b2c3d.B${'A'.repeat(86)}.${'C'.repeat(16)}.${tag}`;
}

/** A synthetic envelope exactly `length` characters long, its parts random (incompressible). */
function envelopeOfLength(length: number): string {
  const head = `v1.${randomBase64Url(64)}.${randomBase64Url(87)}.${randomBase64Url(16)}.`;
  return `${head}${randomBase64Url(length - head.length)}`;
}

/** The longest client id the table takes: 255 characters, random after a reverse-DNS start. */
function longestClientId(): string {
  const head = 'com.example.';
  return `${head}${randomBase64Url(255 - head.length).replaceAll('_', 'x')}`;
}

async function keep(ownerId: string, clientId: string, sealed: string): Promise<void> {
  await keepAppleToken(testSql(), { ownerId, clientId, envelope: sealed }, new Date());
}

/** A key name no other test uses. */
function keyName(): string {
  return `test.key_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
}

async function expiryOf(tx: TxSql, name: string): Promise<{ expires_at: Date; recorded_at: Date } | null> {
  const [row] = await tx<{ expires_at: Date; recorded_at: Date }[]>`
    select expires_at, recorded_at from nett.key_expiries where name = ${name}`;
  return row ?? null;
}

/** How recording `name` expiring at `expires` (recorded a day after the epoch) ends, rolled back. */
async function recordOutcome(name: string, expires: Date): Promise<string> {
  const [result = 'none'] = await outcomes([
    inRollback(async (tx) => tx`select nett.record_key_expiry(${name}, ${expires}, ${new Date(DAY)})`),
  ]);
  return result;
}

/** Records each name's expiry, in order. */
async function recordAll(tx: TxSql, expiries: readonly [string, Date][], recorded: Date): Promise<void> {
  for (const [name, expires] of expiries) {
    // oxlint-disable-next-line no-await-in-loop -- a few rows, in order
    await tx`select nett.record_key_expiry(${name}, ${expires}, ${recorded})`;
  }
}

/** The one follow-up subject of the user, or a failure: the test needs one to go on. */
async function onlySubject(user: TestUser): Promise<string> {
  const rows = await followupsOf(user.userId);
  const [row] = rows;
  if (rows.length !== 1 || row === undefined) throw new Error(`expected one follow-up, found ${rows.length}`);
  return row.subject;
}

interface SignInSnapshot {
  keys: { name: string; expires_at: string; recorded_at: string; warning: string | null }[];
  apple_revocations: { waiting: number; retrying: number; given_up: number };
}

/** The snapshot as `userId` at `now`, then back to the connection's role. */
async function snapshotAs(tx: TxSql, userId: string, now: Date): Promise<SignInSnapshot> {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true),
                  set_config('request.jwt.claim.sub', ${userId}, true)`;
  await tx.unsafe('set local role authenticated');
  const [row] = await tx<{ s: SignInSnapshot }[]>`select nett.admin_sign_in_snapshot(${now}) as s`;
  await tx.unsafe('reset role');
  if (row === undefined) throw new Error('no snapshot');
  return row.s;
}

/** An auth user made inside the caller's transaction (rolled back with it). */
async function userIn(tx: TxSql, label: string): Promise<string> {
  const id = crypto.randomUUID();
  await tx`
    insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
    values (${id}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
            ${`${label}-${id.slice(0, 8)}@nett.test`}, '{}', '{}', now(), now())`;
  return id;
}

describe('nett.apple_sign_in_tokens', () => {
  const users: TestUser[] = [];

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  afterAll(async () => {
    await cleanUp(users);
  });

  it('keeps one token per owner and client id, and a new sign-in replaces it', async () => {
    const user = await person('apple-keep');
    const [first, second, web] = [envelope(), envelope(), envelope()];
    await keepAppleToken(testSql(), { ownerId: user.userId, clientId: APP, envelope: first }, new Date(0));
    await keepAppleToken(testSql(), { ownerId: user.userId, clientId: WEB, envelope: web }, new Date(DAY));
    await keepAppleToken(
      testSql(),
      { ownerId: user.userId, clientId: APP, envelope: second },
      new Date(2 * DAY),
    );
    await expect(tokensOf(user)).resolves.toStrictEqual([
      { client_id: APP, envelope: second, created_at: new Date(2 * DAY) },
      { client_id: WEB, envelope: web, created_at: new Date(DAY) },
    ]);
  });

  it('refuses an owner that does not exist, a client id that is not one, and an envelope out of shape', async () => {
    const user = await person('apple-refuse');
    await expect(
      outcomes([
        keep(crypto.randomUUID(), APP, envelope()),
        keep(user.userId, 'com nettsavings', envelope()),
        keep(user.userId, '', envelope()),
        keep(user.userId, `${APP}\n`, envelope()),
        keep(user.userId, APP, 'sealed-token'),
        keep(user.userId, APP, `v1.kid.${'A'.repeat(87)}.${'C'.repeat(16)}.has space`),
        keep(user.userId, APP, `v0.kid.${'A'.repeat(87)}.${'C'.repeat(16)}.ct`),
        keep(user.userId, APP, envelopeOfLength(2001)),
      ]),
    ).resolves.toStrictEqual(['23503', '23514', '23514', '23514', '23514', '23514', '23514', '23514']);
    await expect(tokensOf(user)).resolves.toStrictEqual([]);
  });

  it('is out of the app role’s reach, even for the owner’s own row', async () => {
    const user = await person('apple-app-role');
    await keepAppleToken(
      testSql(),
      { ownerId: user.userId, clientId: APP, envelope: envelope() },
      new Date(),
    );
    const refused = await outcomes([
      asUser(user, async ({ tx }) => tx`select * from nett.apple_sign_in_tokens`),
      asUser(
        user,
        async ({ tx }) => tx`
        insert into nett.apple_sign_in_tokens (owner_id, client_id, envelope, created_at)
        values (${user.userId}, ${WEB}, ${envelope()}, now())`,
      ),
      asUser(user, async ({ tx }) => tx`update nett.apple_sign_in_tokens set created_at = now()`),
      asUser(user, async ({ tx }) => tx`delete from nett.apple_sign_in_tokens`),
      asUser(
        user,
        async ({ tx }) => tx`select nett.keep_apple_token(${user.userId}, ${WEB}, ${envelope()}, now())`,
      ),
      asUser(user, async ({ tx }) => tx`select nett.queue_apple_token_followups(${user.userId}, now())`),
    ]);
    expect(refused).toStrictEqual(['42501', '42501', '42501', '42501', '42501', '42501']);
    await expect(tokensOf(user)).resolves.toHaveLength(1);
  });

  it('gives the runtime role the functions and not the table', async () => {
    const [row] = await testSql()<{ fns: boolean; table: boolean; service: boolean }[]>`
      select bool_and(has_function_privilege('nett_app', f, 'execute')) as fns,
             has_table_privilege('nett_app', 'nett.apple_sign_in_tokens', 'select, insert, update, delete') as table,
             has_table_privilege('service_role', 'nett.apple_sign_in_tokens', 'select, insert, update, delete') as service
      from unnest(array[
        'nett.keep_apple_token(uuid, text, text, timestamptz)',
        'nett.queue_apple_token_followups(uuid, timestamptz)'
      ]) f`;
    expect(row).toStrictEqual({ fns: true, table: false, service: false });
  });

  it('lets no runtime or app role record a key expiry: only the renewal script, as postgres', async () => {
    const roles = ['nett_app', 'service_role', 'authenticated', 'anon'];
    const rows = await testSql()<{ role: string; may: boolean }[]>`
      select r as role, has_function_privilege(r, 'nett.record_key_expiry(text, timestamptz, timestamptz)', 'execute') as may
      from unnest(${roles}::text[]) r`;
    const [script] = await testSql()<{ may: boolean }[]>`
      select has_function_privilege('postgres', 'nett.record_key_expiry(text, timestamptz, timestamptz)', 'execute') as may`;
    expect({ others: rows.filter((r) => r.may).map((r) => r.role), postgres: script?.may }).toStrictEqual({
      others: [],
      postgres: true,
    });
  });

  it('survives Start over, which says the sign-in is kept', async () => {
    const user = await person('apple-start-over');
    const sealed = envelope();
    await keepAppleToken(testSql(), { ownerId: user.userId, clientId: APP, envelope: sealed }, new Date(0));
    await asUser(user, async (ctx) => resetWorkspace(ctx, { trackFrom: '2026-12-01' }), {
      now: new Date('2026-12-10T08:00:00.000Z'),
    });
    await expect(tokensOf(user)).resolves.toStrictEqual([
      { client_id: APP, envelope: sealed, created_at: new Date(0) },
    ]);
    expect(startOverList('kept')).toContain('Your sign-in, passkeys and settings');
  });

  it('goes with the auth user', async () => {
    const user = await person('apple-cascade');
    await keepAppleToken(
      testSql(),
      { ownerId: user.userId, clientId: APP, envelope: envelope() },
      new Date(),
    );
    await deleteTestUsers(user);
    await expect(tokensOf(user)).resolves.toStrictEqual([]);
  });
});

describe('nett.queue_apple_token_followups', () => {
  const users: TestUser[] = [];

  async function person(label: string): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    return user;
  }

  afterAll(async () => {
    await cleanUp(users);
  });

  it('queues every kept token as `<owner> <client id> <envelope>`, and leaves the tokens in place', async () => {
    const user = await person('apple-queue');
    const [app, web] = [envelope(), envelope()];
    await keepAppleToken(testSql(), { ownerId: user.userId, clientId: APP, envelope: app }, new Date(0));
    await keepAppleToken(testSql(), { ownerId: user.userId, clientId: WEB, envelope: web }, new Date(0));
    await expect(queueAppleTokenFollowups(testSql(), user.userId, QUEUED_AT)).resolves.toBe(2);
    await expect(followupsOf(user.userId)).resolves.toMatchObject([
      { subject: `${user.userId} ${APP} ${app}`, attempts: 0, created_at: QUEUED_AT, given_up_at: null },
      { subject: `${user.userId} ${WEB} ${web}`, attempts: 0, created_at: QUEUED_AT, given_up_at: null },
    ]);
    await expect(tokensOf(user)).resolves.toHaveLength(2);
  });

  it('keeps and queues the longest envelope with the longest client id: the queue’s key still fits', async () => {
    const user = await person('apple-queue-longest');
    const [clientId, sealed] = [longestClientId(), envelopeOfLength(2000)];
    await keepAppleToken(testSql(), { ownerId: user.userId, clientId, envelope: sealed }, new Date(0));
    await expect(queueAppleTokenFollowups(testSql(), user.userId, QUEUED_AT)).resolves.toBe(1);
    const [row] = await followupsOf(user.userId);
    expect({ length: row?.subject.length, subject: row?.subject }).toStrictEqual({
      length: 36 + 1 + 255 + 1 + 2000,
      subject: `${user.userId} ${clientId} ${sealed}`,
    });
  });

  it('queues nothing for an owner who kept no token', async () => {
    const user = await person('apple-queue-none');
    await expect(queueAppleTokenFollowups(testSql(), user.userId, QUEUED_AT)).resolves.toBe(0);
    await expect(followupsOf(user.userId)).resolves.toStrictEqual([]);
  });

  it('starts a follow-up over when the same token is queued again (a second deletion)', async () => {
    const user = await person('apple-queue-again');
    await keepAppleToken(
      testSql(),
      { ownerId: user.userId, clientId: APP, envelope: envelope() },
      new Date(0),
    );
    await queueAppleTokenFollowups(testSql(), user.userId, QUEUED_AT);
    const failedTry = { kind: 'apple_token' as const, subject: await onlySubject(user) };
    await deferDeletionFollowup(testSql(), failedTry, QUEUED_AT, 'http_503');
    await expect(followupsOf(user.userId)).resolves.toMatchObject([{ attempts: 1 }]);
    const later = new Date(QUEUED_AT.getTime() + DAY);
    await expect(queueAppleTokenFollowups(testSql(), user.userId, later)).resolves.toBe(1);
    await expect(followupsOf(user.userId)).resolves.toMatchObject([{ attempts: 0, created_at: later }]);
  });

  it('refuses an owner id that is not one before asking the database', async () => {
    await expect(queueAppleTokenFollowups(testSql(), 'not-a-uuid', QUEUED_AT)).rejects.toThrow(RangeError);
  });
});

describe('nett.key_expiries', () => {
  let admin: Sql;
  const users: TestUser[] = [];

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
    await deleteTestUsers(...users);
  });

  it('records an expiry and replaces it on renewal', async () => {
    const name = keyName();
    const result = await inRollback(async (tx) => {
      await tx`select nett.record_key_expiry(${name}, ${new Date(100 * DAY)}, ${new Date(0)})`;
      const first = await expiryOf(tx, name);
      await tx`select nett.record_key_expiry(${name}, ${new Date(250 * DAY)}, ${new Date(100 * DAY)})`;
      return { first, second: await expiryOf(tx, name) };
    });
    expect(result).toStrictEqual({
      first: { expires_at: new Date(100 * DAY), recorded_at: new Date(0) },
      second: { expires_at: new Date(250 * DAY), recorded_at: new Date(100 * DAY) },
    });
  });

  it('refuses a name out of shape and an expiry that is not after the recording', async () => {
    await expect(
      Promise.all([
        recordOutcome('Apple.secret', new Date(2 * DAY)),
        recordOutcome('apple', new Date(2 * DAY)),
        recordOutcome('apple.web client', new Date(2 * DAY)),
        recordOutcome(keyName(), new Date(DAY)),
        recordOutcome(keyName(), new Date(0)),
      ]),
    ).resolves.toStrictEqual(['23514', '23514', '23514', '23514', '23514']);
  });

  it('is out of the app role’s reach, table and writer alike', async () => {
    const user = await createTestUser('keys-app-role');
    users.push(user);
    const refused = await outcomes([
      asUser(user, async ({ tx }) => tx`select * from nett.key_expiries`),
      asUser(
        user,
        async ({ tx }) => tx`select nett.record_key_expiry(${keyName()}, now() + interval '1 day', now())`,
      ),
    ]);
    expect(refused).toStrictEqual(['42501', '42501']);
  });

  describe('nett.admin_sign_in_snapshot', () => {
    it('refuses anyone who is not an admin', async () => {
      const outcome = await outcomes([
        inRollback(
          async (tx) => {
            const person = await userIn(tx, 'keys-not-admin');
            return snapshotAs(tx, person, new Date());
          },
          { sql: admin },
        ),
      ]);
      expect(outcome).toStrictEqual(['42501']);
    });

    it('lists every expiry soonest first, warning 30 and 7 days ahead and once expired', async () => {
      const now = new Date('2026-12-10T00:00:00.000Z');
      const names = [keyName(), keyName(), keyName(), keyName()];
      const snapshot = await inRollback(
        async (tx) => {
          const operator = await userIn(tx, 'keys-admin');
          await tx`insert into nett.admins (user_id) values (${operator})`;
          const [far, month, week, gone] = names;
          const after = (days: number): Date => new Date(now.getTime() + days * DAY);
          await recordAll(
            tx,
            [
              [String(far), after(31)],
              [String(month), after(30)],
              [String(week), after(7)],
              [String(gone), after(0)],
            ],
            after(-200),
          );
          return snapshotAs(tx, operator, now);
        },
        { sql: admin, isolation: 'repeatable read' },
      );
      const mine = snapshot.keys.filter((k) => names.includes(k.name));
      expect(mine.map((k) => [k.name, k.warning])).toStrictEqual([
        [names[3], 'expired'],
        [names[2], 'within_7_days'],
        [names[1], 'within_30_days'],
        [names[0], null],
      ]);
    });

    it('counts Apple revocations waiting, retrying and given up, and names nobody', async () => {
      const result = await inRollback(
        async (tx) => {
          const operator = await userIn(tx, 'keys-admin-queue');
          await tx`insert into nett.admins (user_id) values (${operator})`;
          const before = await snapshotAs(tx, operator, new Date());
          const owner = crypto.randomUUID();
          const subject = (n: number): string => `${owner} ${APP} ${envelope(`ct${n}`)}`;
          for (const n of [1, 2, 3, 4]) {
            // oxlint-disable-next-line no-await-in-loop -- four rows, in order
            await tx`select nett.queue_deletion_followup('apple_token', ${subject(n)}, ${QUEUED_AT})`;
          }
          await tx`update nett.deletion_followups set attempts = 2 where kind = 'apple_token' and subject = ${subject(2)}`;
          await tx`update nett.deletion_followups set given_up_at = now() where kind = 'apple_token' and subject in (${subject(3)}, ${subject(4)})`;
          const after = await snapshotAs(tx, operator, new Date());
          return { before, after, owner };
        },
        { sql: admin, isolation: 'repeatable read' },
      );
      const { before, after, owner } = result;
      expect({
        waiting: after.apple_revocations.waiting - before.apple_revocations.waiting,
        retrying: after.apple_revocations.retrying - before.apple_revocations.retrying,
        given_up: after.apple_revocations.given_up - before.apple_revocations.given_up,
      }).toStrictEqual({ waiting: 1, retrying: 1, given_up: 2 });
      expect(JSON.stringify(after)).not.toContain(owner);
    });
  });
});
