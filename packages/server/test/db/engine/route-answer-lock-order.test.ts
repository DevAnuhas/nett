/**
 * Review-26 of the D-070 lock order (d1a1b99): a route answer against a card SMS.
 *
 * Answering "Which account is this?" (route_account) is an answer path that re-runs ingest for
 * every SMS waiting on that card (linkRoute -> processSms, one by one, in arrival order). Each run
 * locks its own candidates in id order, but not the union: the first SMS's candidates stay locked
 * while the second's are taken. A card SMS arriving meanwhile, whose window spans both (an entry on
 * Unassigned payment is every card's candidate), takes them in id order the other way round: a
 * deadlock, and Postgres can abort the bank SMS. D-070's table does not list it (an answer locks its
 * own transaction, its question, then what a saved rule files). New with the candidate lock
 * (650512e): before it, ingest locked no candidates.
 *
 * Deterministic: the middle receipt is held so the card SMS locks the low one and parks; the answer
 * locks the high one, parks on the card SMS and is left past its deadlock check; then the card SMS
 * goes on and closes the cycle, so Postgres aborts the SMS.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDevice } from '../../../src/access.ts';
import { swapParsersForTests } from '../../../src/engine/parsers.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { createIngestHandler } from '../../../src/platform/ingest-http.ts';
import { answerQuestion } from '../../../src/review.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { testBank } from './testbank.ts';
import {
  deadlockVictim,
  held,
  outcome,
  parkedOrDone,
  pastDeadlockCheck,
  recordBackend,
  run,
  side,
  until,
} from './race-kit.ts';
import type { Side } from './race-kit.ts';
import { CARD_SMS, routeRace, shortcutPost } from './route-race.ts';
import type { RouteRace } from './route-race.ts';

/**
 * Holds `middle`; starts `ingest` (which locks `low`, then parks on `middle`); answers the route
 * question (its first SMS locks `high`, its second parks on `low`); waits out the answer's deadlock
 * check; then lets `middle` go, so the card SMS parks on `high` and closes the cycle.
 */
async function routeWhileParked(
  user: TestUser,
  race: RouteRace,
  ingest: (smsSide: Side) => Promise<unknown>,
): Promise<{ sms: PromiseSettledResult<unknown>; answer: PromiseSettledResult<unknown> }> {
  const middle = held(
    async (tx) => tx`select id from nett.transactions where id = ${race.middle} for update`,
  );
  await until(middle.ready, 'the middle receipt to be held');
  const smsSide = side();
  const ingested = ingest(smsSide);
  await expect(
    parkedOrDone(smsSide, 'the card SMS to lock the low receipt and park on the middle one'),
  ).resolves.toBe(true);
  const answerSide = side();
  const answered = run(user, answerSide, async (ctx) =>
    answerQuestion(ctx, { questionId: race.question, answer: { optionId: race.optionId } }),
  );
  await expect(parkedOrDone(answerSide, 'the route answer to park on the card SMS')).resolves.toBe(true);
  await pastDeadlockCheck();
  middle.release();
  const [s, a] = await Promise.allSettled([ingested, answered, middle.done]);
  return { sms: s, answer: a };
}

describe('a route answer against a card SMS (review-26)', () => {
  const users: TestUser[] = [];
  let restore: () => void;
  beforeAll(() => {
    restore = swapParsersForTests([testBank]);
  });
  afterAll(async () => {
    restore();
    await deleteTestUsers(...users);
  });

  async function fresh(label: string): Promise<{ user: TestUser; race: RouteRace }> {
    const user = await createTestUser(label);
    users.push(user);
    return { user, race: await routeRace(user) };
  }

  it('never aborts a card SMS while the user routes a card whose SMS were waiting', async () => {
    const { user, race } = await fresh('lock-order-route');
    const { sms: s, answer: a } = await routeWhileParked(user, race, async (smsSide) =>
      run(user, smsSide, async (ctx) => ingestSms(ctx, CARD_SMS)),
    );
    // Today Postgres aborts the card SMS with "deadlock detected" (40P01). Through the Shortcut,
    // ingest's one retry lands it (below); a second abort would lose it.
    expect({
      sms: outcome(s),
      smsDeadlocked: deadlockVictim(s),
      answerDeadlocked: deadlockVictim(a),
    }).toMatchObject({
      sms: { status: 'accepted', detail: { outcome: 'estimated' } },
      smsDeadlocked: false,
      answerDeadlocked: false,
    });
  });

  it('lands the card SMS once through the Shortcut, retried after the real deadlock', async () => {
    const { user, race } = await fresh('lock-order-route-http');
    const { token } = await asUser(user, async (ctx) => createDevice(ctx, 'Race phone'));
    const { sms: s, answer: a } = await routeWhileParked(user, race, async (smsSide) => {
      const handler = createIngestHandler({
        sql: testSql(),
        now: () => new Date('2026-11-11T10:06:00+05:30'),
        ingestSms: async (ctx, input) => {
          await recordBackend(ctx, smsSide);
          return ingestSms(ctx, input);
        },
      });
      try {
        const res = await handler(shortcutPost(token, CARD_SMS));
        const body: unknown = await res.json();
        return { status: res.status, body };
      } finally {
        smsSide.done = true;
      }
    });
    const audits = await testSql()<{ outcome: string; detail: Record<string, unknown> }[]>`
      select outcome, detail from nett.audit_log where owner_id = ${user.userId} and action = 'ingest.sms'`;
    const stored = await testSql()<{ n: number }[]>`
      select count(*)::integer as n from nett.originals
      where owner_id = ${user.userId} and kind = 'sms' and body = ${CARD_SMS.text}`;
    expect({ sms: outcome(s), answer: a.status, audits: [...audits], stored: [...stored] }).toMatchObject({
      sms: { status: 202, body: { status: 'accepted' } },
      answer: 'fulfilled',
      audits: [{ outcome: 'ok', detail: { retried: 1, result: 'accepted' } }],
      stored: [{ n: 1 }],
    });
  });
});
