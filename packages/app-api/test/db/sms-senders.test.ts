/**
 * A bank's SMS sender bound to one of the person's accounts (D-132; formats/senders.ts) through the
 * app API: GET, POST and DELETE /v1/sms-senders as the iPhone app calls them. Every answer is
 * compared whole, ids as their ref names (contract-kit normalize), and the contract fixtures
 * (fixtures/post-sms-sender, get-sms-senders, delete-sms-sender) are replayed exactly. Each test seeds
 * its own users; synthetic data only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { accounts } from '@nett/server';
import { asUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { QUERY_LIMITS } from '../../src/limits.ts';
import { normalize, resolve } from './contract-kit.ts';
import type { Fixture } from './contract-kit.ts';
import { appApi, appAudit, field, tickingClock } from './kit.ts';
import type { Api } from './kit.ts';
import { API_START, SEED_NOW, seedLightUser } from './seed.ts';
import { readFixture } from './fixture-files.ts';

/** The SMS sender routes' contract fixtures (D-132), in the order they run. */
const SMS_SENDER_FIXTURE_NAMES = ['post-sms-sender', 'get-sms-senders', 'delete-sms-sender'] as const;

/** The use-cases' refusals, in the words the app shows (formats/senders.ts). */
const NOT_A_SENDER = 'A bank’s sender is the name or number its messages come from, such as SAMPLEBNK.';
const PLUG_IN_SENDER = 'Nett already knows this sender’s bank.';
const NO_BANK_MESSAGES = 'Bank messages belong to a bank account or a card.';
const BOUND_ELSEWHERE = 'This sender is already set up for another account.';

type Answer = Fixture['response'];

const NOTHING_BOUND: Answer = { status: 200, body: { senders: [] } };
const UNBOUND: Answer = { status: 204, body: null };

function refused(status: number, code: string, message: string): Answer {
  return { status, body: { error: { code, message } } };
}

/** `status code` of an error answer, e.g. '400 invalid_input'. */
function statusCode(answer: Answer): string {
  return `${answer.status} ${String(field(answer.body, 'error', 'code'))}`;
}

interface Setup {
  user: TestUser;
  api: Api;
  /** The light seed's refs, plus a card and an archived card (both bank-statement places). */
  refs: Record<string, string>;
}

/**
 * Runs `fn` on each item one after another, as one app sends requests: the audit rows then follow
 * the same order.
 */
async function inOrder<T, R>(items: readonly T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (const item of items) {
    // oxlint-disable-next-line no-await-in-loop -- one request at a time, in order
    out.push(await fn(item));
  }
  return out;
}

function ref(s: Setup, name: string): string {
  const value = s.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

/**
 * Calls the app API as `s.user`, as a fixture's request reads (`body: null` sends none):
 * placeholders in the path and body resolved, the answer normalised.
 */
async function send(s: Setup, method: string, path: string, body: unknown = null): Promise<Answer> {
  const opts = body === null ? {} : { body: resolve(body, s.refs) };
  const reply = await s.api.call(s.user, method, resolve(path, s.refs), opts);
  return { status: reply.status, body: normalize(reply.body, s.refs) };
}

async function list(s: Setup): Promise<Answer> {
  return send(s, 'GET', '/v1/sms-senders');
}

/** Binds `sender` to the place named `place` in the refs. */
async function bind(s: Setup, sender: string, place: string): Promise<Answer> {
  return send(s, 'POST', '/v1/sms-senders', { sender, accountId: `<${place}>` });
}

/** Unbinds the sender a path segment names (already percent-encoded where it needs to be). */
async function unbind(s: Setup, segment: string): Promise<Answer> {
  return send(s, 'DELETE', `/v1/sms-senders/${segment}`);
}

/** One bound sender, as GET lists it. */
function listed(sender: string, place: string): Answer {
  return { status: 200, body: { senders: [{ sender, accountId: `<${place}>` }] } };
}

/** The app's audit rows for the SMS sender routes: action, outcome, target (as a ref name), detail. */
async function senderAudits(s: Setup): Promise<unknown[]> {
  const rows = await appAudit(s.user);
  return rows
    .filter((row) => row.action.endsWith('_sms_sender'))
    .map((row) => [row.action, row.outcome, row.target_type, normalize(row.target_id, s.refs), row.detail]);
}

describe('app API SMS senders', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<Setup> {
    const seeded = await seedLightUser(label);
    users.push(seeded.user);
    const cards = await asUser(
      seeded.user,
      async (ctx) => {
        const card = await accounts.createAccount(ctx, {
          kind: 'credit_card',
          name: 'Sample card',
          currency: 'LKR',
        });
        const oldCard = await accounts.createAccount(ctx, {
          kind: 'credit_card',
          name: 'Sample old card',
          currency: 'LKR',
        });
        await accounts.archiveAccount(ctx, oldCard.id);
        return { 'account:card': card.id, 'account:old-card': oldCard.id };
      },
      { now: SEED_NOW },
    );
    return {
      user: seeded.user,
      api: await appApi({ now: tickingClock(API_START) }),
      refs: { ...seeded.refs, ...cards },
    };
  }

  it('lists nothing before a sender is bound', async () => {
    const s = await setup('app-sms-none');
    await expect(list(s)).resolves.toStrictEqual(NOTHING_BOUND);
  });

  it('answers the frozen contract: a number bound as typed, listed and unbound in its one form', async () => {
    const s = await setup('app-sms-contract');
    const fixtures = await Promise.all(
      SMS_SENDER_FIXTURE_NAMES.map(async (name) => ({ name, fixture: await readFixture(name) })),
    );
    const answers = await inOrder(fixtures, async ({ name, fixture }) => {
      const { method, path, body } = fixture.request;
      return { name, response: await send(s, method, path, body) };
    });
    expect(answers).toStrictEqual(
      fixtures.map(({ name, fixture }) => ({ name, response: fixture.response })),
    );
    // Unbound: the list is empty again.
    await expect(list(s)).resolves.toStrictEqual(NOTHING_BOUND);
  });

  it('unbinds a sender however the path writes it: %2B, a raw "+", the local number, spaced', async () => {
    const s = await setup('app-sms-unbind-forms');
    const forms = ['%2B94771234567', '+94771234567', '0771234567', '%2B94%2077%20123%204567'];
    const answers = await inOrder(forms, async (segment) => ({
      segment,
      bound: await bind(s, '+94 77 123 4567', 'account:combank'),
      removed: await unbind(s, segment),
      after: await list(s),
    }));
    expect(answers).toStrictEqual(
      forms.map((segment) => ({
        segment,
        bound: { status: 200, body: { sender: '+94771234567', accountId: '<account:combank>' } },
        removed: UNBOUND,
        after: NOTHING_BOUND,
      })),
    );
  });

  it('unbinds a sender that is not bound as a success, every time', async () => {
    const s = await setup('app-sms-unbind-twice');
    await bind(s, 'SAMPLEBNK', 'account:combank');
    const answers = await inOrder(['SAMPLEBNK', 'SAMPLEBNK', 'OTHERBNK'], async (segment) =>
      unbind(s, segment),
    );
    expect({ answers, after: await list(s) }).toStrictEqual({
      answers: [UNBOUND, UNBOUND, UNBOUND],
      after: NOTHING_BOUND,
    });
  });

  it('binds a sender once: again to its account is the same answer, to another account a conflict', async () => {
    const s = await setup('app-sms-conflict');
    const answers = await inOrder(
      [
        ['  samplebnk ', 'account:combank'],
        ['SAMPLEBNK', 'account:combank'],
        ['Sample-Bnk', 'account:card'],
      ] as const,
      async ([sender, place]) => bind(s, sender, place),
    );
    const bound: Answer = { status: 200, body: { sender: 'SAMPLEBNK', accountId: '<account:combank>' } };
    expect({ answers, after: await list(s) }).toStrictEqual({
      answers: [bound, bound, refused(409, 'conflict', BOUND_ELSEWHERE)],
      after: listed('SAMPLEBNK', 'account:combank'),
    });
  });

  it('refuses an empty or plug-in sender and a place that takes no bank messages, in words, storing nothing', async () => {
    const s = await setup('app-sms-refusals');
    const attempts = [
      { sender: '', place: 'account:combank', answer: refused(400, 'invalid_input', NOT_A_SENDER) },
      { sender: ' - . ', place: 'account:combank', answer: refused(400, 'invalid_input', NOT_A_SENDER) },
      { sender: 'COMBANK', place: 'account:combank', answer: refused(400, 'invalid_input', PLUG_IN_SENDER) },
      { sender: 'Com-Bank', place: 'account:card', answer: refused(400, 'invalid_input', PLUG_IN_SENDER) },
      {
        sender: 'SAMPLEBNK',
        place: 'account:wallet',
        answer: refused(400, 'invalid_input', NO_BANK_MESSAGES),
      },
      {
        sender: 'SAMPLEBNK',
        place: 'account:old-card',
        answer: refused(400, 'invalid_input', NO_BANK_MESSAGES),
      },
      { sender: 'SAMPLEBNK', place: 'person:ama', answer: refused(400, 'invalid_input', NO_BANK_MESSAGES) },
    ];
    const answers = await inOrder(attempts, async ({ sender, place }) => bind(s, sender, place));
    const unknownPlace = await send(s, 'POST', '/v1/sms-senders', {
      sender: 'SAMPLEBNK',
      accountId: crypto.randomUUID(),
    });
    expect({ answers, unknownPlace, after: await list(s) }).toStrictEqual({
      answers: attempts.map(({ answer }) => answer),
      // places.get's refusal, as every route that names an account answers it.
      unknownPlace: refused(404, 'not_found', 'place not found'),
      after: NOTHING_BOUND,
    });
    await expect(senderAudits(s)).resolves.toStrictEqual([
      ...attempts.map(() => ['app.bind_sms_sender', 'error', null, null, { error: 'invalid_input' }]),
      ['app.bind_sms_sender', 'error', null, null, { error: 'not_found' }],
    ]);
  });

  it('refuses a malformed body or an over-long path sender before anything runs', async () => {
    const s = await setup('app-sms-malformed');
    const tooLong = 'S'.repeat(QUERY_LIMITS.smsSenderMaxChars + 1);
    const answers = await inOrder(
      [
        ['POST', '/v1/sms-senders', { sender: 'SAMPLEBNK' }],
        ['POST', '/v1/sms-senders', { sender: 'SAMPLEBNK', accountId: 'not-a-uuid' }],
        ['POST', '/v1/sms-senders', { sender: tooLong, accountId: '<account:combank>' }],
        ['POST', '/v1/sms-senders', { sender: 'SAMPLEBNK', accountId: '<account:combank>', kind: 'bank' }],
        ['DELETE', `/v1/sms-senders/${tooLong}`, null],
      ] as const,
      async ([method, path, body]) => send(s, method, path, body),
    );
    expect({ answers: answers.map((a) => statusCode(a)), after: await list(s) }).toStrictEqual({
      answers: answers.map(() => '400 invalid_input'),
      after: NOTHING_BOUND,
    });
    await expect(senderAudits(s)).resolves.toStrictEqual([
      ...Array.from({ length: 4 }, () => [
        'app.bind_sms_sender',
        'error',
        null,
        null,
        { error: 'invalid_input' },
      ]),
      ['app.unbind_sms_sender', 'error', null, null, { error: 'invalid_input' }],
    ]);
  });

  it('keeps each person’s senders their own: another sees none, cannot bind to their account or unbind theirs', async () => {
    const alice = await setup('app-sms-alice');
    const bob = await setup('app-sms-bob');
    await bind(alice, 'SAMPLEBNK', 'account:combank');
    const bobs = {
      before: await list(bob),
      bindToAlicesAccount: await send(bob, 'POST', '/v1/sms-senders', {
        sender: 'OTHERBNK',
        accountId: ref(alice, 'account:combank'),
      }),
      unbindAlicesSender: await unbind(bob, 'SAMPLEBNK'),
    };
    // Senders are one per person, not one in Nett: Bob binds the same sender to his own account.
    const bobsOwn = await bind(bob, 'SAMPLEBNK', 'account:combank');
    // Each list is normalised with its owner's refs: <account:combank> is the owner's own id.
    expect({ bobs, bobsOwn, alice: await list(alice), bob: await list(bob) }).toStrictEqual({
      bobs: {
        before: NOTHING_BOUND,
        bindToAlicesAccount: refused(404, 'not_found', 'place not found'),
        unbindAlicesSender: UNBOUND,
      },
      bobsOwn: { status: 200, body: { sender: 'SAMPLEBNK', accountId: '<account:combank>' } },
      alice: listed('SAMPLEBNK', 'account:combank'),
      bob: listed('SAMPLEBNK', 'account:combank'),
    });
  });

  it('audits a bind against its account and an unbind with no target, and never records a sender', async () => {
    const s = await setup('app-sms-audit');
    await inOrder(
      [
        async () => bind(s, '0771234567', 'account:combank'),
        async () => bind(s, 'SAMPLEBNK', 'account:card'),
        async () => list(s),
        async () => unbind(s, '%2B94771234567'),
        async () => bind(s, 'SAMPLEBNK', 'account:combank'),
      ],
      async (call) => call(),
    );
    await expect(senderAudits(s)).resolves.toStrictEqual([
      ['app.bind_sms_sender', 'ok', 'account', '<account:combank>', {}],
      ['app.bind_sms_sender', 'ok', 'account', '<account:card>', {}],
      ['app.unbind_sms_sender', 'ok', null, null, {}],
      ['app.bind_sms_sender', 'error', null, null, { error: 'conflict' }],
    ]);
    const everything = JSON.stringify(await appAudit(s.user));
    expect(everything).not.toMatch(/771234567|SAMPLEBNK/iu);
  });
});
