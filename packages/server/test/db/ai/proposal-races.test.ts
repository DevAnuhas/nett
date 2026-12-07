/**
 * Proposals under concurrency (docs/ai.md §6, §7, §10.4; D-122):
 *
 * - Remember, replacing a merchant's split, against a Confirm of that split's pre-fill on another
 *   question of the same merchant. Every writer takes the payments, then the question, then the
 *   question's proposals; so must Remember when it removes and re-makes the merchant's pre-fills,
 *   or the two wait on each other and Postgres aborts one (deadlock_detected).
 * - A question raised during Remember: only the questions it locked receive pre-fills.
 * - The hourly rate of Explain and Answer against calls made at the same moment: the limit holds
 *   for calls in flight too, so one person cannot run past it (and spend the day's cap) by sending
 *   them all at once.
 *
 * The interleaving is forced, not hoped for: a test transaction holds a row Remember must delete,
 * and each step waits until Postgres reports the backend blocked. Every test makes its own owner.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { proposeFromMemory } from '../../../src/ai/memory-proposals.ts';
import type { AttachReceiptInput } from '../../../src/contracts.ts';
import { one } from '../../../src/db.ts';
import type { TxSql } from '../../../src/db.ts';
import { ai, entries } from '../../../src/index.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { codeOf } from '../platform/outcomes.ts';
import {
  aiUseCases,
  anotherBill,
  explainCaller,
  halfWithAma,
  minutesLater,
  NOW,
  rendezvousModel,
  scriptedModel,
  seedWorld,
  webActor,
} from './proposal-kit.ts';
import type { World } from './proposal-kit.ts';

interface Owner {
  user: TestUser;
  world: World;
}

/** How long a step may wait for Postgres to report a backend blocked (well inside the test timeout). */
const BLOCKED_WITHIN_MS = 10_000;

async function pause(ms: number): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- a plain delay between polls
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/** The backend waiting on a lock `holder` holds, once Postgres reports one. */
async function blockedBy(holder: number): Promise<number> {
  const deadline = Date.now() + BLOCKED_WITHIN_MS;
  while (Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- polling until the wait shows
    const rows = await testSql()<{ pid: number }[]>`
      select pid from pg_stat_activity where ${holder}::int = any(pg_blocking_pids(pid))`;
    const [row] = rows;
    if (row !== undefined) return row.pid;
    // oxlint-disable-next-line no-await-in-loop -- see above
    await pause(25);
  }
  throw new Error(`nothing waited on backend ${holder}`);
}

/** A transaction holding rows until released, with its backend's pid. */
interface Hold {
  pid: number;
  release: () => void;
  done: Promise<unknown>;
}

async function holdRows(takeLock: (tx: TxSql) => Promise<unknown>): Promise<Hold> {
  const releases: (() => void)[] = [];
  // oxlint-disable-next-line promise/avoid-new -- released by the test, from outside the transaction
  const held = new Promise<void>((resolve) => {
    releases.push(resolve);
  });
  const lockedWith: ((pid: number) => void)[] = [];
  // oxlint-disable-next-line promise/avoid-new -- the backend's pid, once the lock is held
  const locked = new Promise<number>((resolve) => {
    lockedWith.push(resolve);
  });
  const done = testSql().begin(async (tx) => {
    const me = one(await tx<{ pid: number }[]>`select pg_backend_pid() as pid`, 'backend');
    await takeLock(tx);
    for (const tell of lockedWith) tell(me.pid);
    await held;
  });
  return {
    pid: await locked,
    release: () => {
      for (const open of releases) open();
    },
    done,
  };
}

/** How a call ended: 'ok', a NettError code, or a Postgres error code. */
async function outcome(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'ok';
  } catch (error) {
    return codeOf(error);
  }
}

function hostingReceipt(marker: number): AttachReceiptInput {
  return {
    bytes: Uint8Array.of(255, 216, 255, marker),
    mimeType: 'image/jpeg',
    via: 'web',
    extracted: { merchant: 'Sample Hosting', date: '2026-11-29', total: { minor: 700_000, currency: 'LKR' } },
  };
}

describe('proposals under concurrency', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function owner(label: string): Promise<Owner> {
    const user = await createTestUser(label);
    users.push(user);
    const world = await asUser(user, async (ctx) => seedWorld(ctx), { now: NOW });
    return { user, world };
  }

  it('remember replacing a split and a Confirm of its pre-fill never deadlock', async () => {
    const o = await owner('ai-race-remember');
    // The merchant's earlier split (Ama pays half), its people linked, and its pre-fill on a second
    // hosting bill.
    const split = {
      categoryId: o.world.subscriptions,
      myWeight: 1,
      shares: [{ personId: o.world.ama, weight: 1 }],
    };
    const old = one(
      await testSql()<{ id: string }[]>`
      insert into nett.memory_facts (owner_id, fact, original_words, merchant_key, merchant_label, split, source_date, created_via)
      values (${o.user.userId}, 'Hosting is split with Ama.', 'split it with Ama', 'SAMPLE HOSTING', 'SAMPLE HOSTING',
              ${testSql().json(split)}, '2026-11-01', 'seed')
      returning id`,
      'fact',
    );
    await testSql()`insert into nett.memory_fact_people (owner_id, fact_id, person_id)
                    values (${o.user.userId}, ${old.id}, ${o.world.ama})`;
    const next = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
    await asUser(o.user, async (ctx) => proposeFromMemory(ctx, { questionIds: [next.question] }), {
      now: NOW,
    });
    const prefill = one(
      await testSql()<{ id: string; version: number }[]>`
        select id, version from nett.ai_proposals
        where question_id = ${next.question} and source = 'memory' and status = 'open'`,
      'pre-fill',
    );
    // The first bill explained and confirmed: its offer replaces the merchant's split when remembered.
    const explained = await aiUseCases().explainQuestion(
      testSql(),
      explainCaller(webActor(o.user)),
      scriptedModel(halfWithAma).ports,
      { questionId: o.world.billQuestion, text: 'Ama owes me half', now: NOW },
    );
    await asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: explained.proposalId }), {
      now: NOW,
    });

    // Hold the old fact's people links: Remember waits there, after it has removed the old pre-fill.
    const hold = await holdRows(
      async (tx) => tx`select 1 from nett.memory_fact_people where fact_id = ${old.id} for update`,
    );
    try {
      const remembered = outcome(
        asUser(o.user, async (ctx) => ai.rememberProposal(ctx, { proposalId: explained.proposalId }), {
          now: minutesLater(2),
        }),
      );
      const rememberPid = await blockedBy(hold.pid);
      // Meanwhile the person confirms the old split's pre-fill on the second bill.
      const confirmed = outcome(
        asUser(
          o.user,
          async (ctx) => ai.confirmProposal(ctx, { proposalId: prefill.id, version: prefill.version }),
          { now: minutesLater(2) },
        ),
      );
      await blockedBy(rememberPid);
      hold.release();
      await hold.done;
      const [rememberOutcome, confirmOutcome] = await Promise.all([remembered, confirmed]);
      // Remember goes through; the Confirm either went first or finds its pre-fill replaced. Neither
      // is aborted by Postgres.
      expect(rememberOutcome).toBe('ok');
      expect(['ok', 'not_found', 'conflict']).toContain(confirmOutcome);
    } finally {
      hold.release();
      await hold.done.catch(() => null);
    }
  });

  it('pre-fills only the questions Remember locked', async () => {
    const o = await owner('ai-race-late-question');
    const before = await asUser(o.user, async (ctx) => anotherBill(ctx), { now: NOW });
    const explained = await aiUseCases().explainQuestion(
      testSql(),
      explainCaller(webActor(o.user)),
      scriptedModel(halfWithAma).ports,
      { questionId: o.world.billQuestion, text: 'Ama owes me half', now: NOW },
    );
    await asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: explained.proposalId }), {
      now: NOW,
    });

    // The wait proves Remember already read its question set. A new bill can commit during it.
    const hold = await holdRows(
      async (tx) => tx`select 1 from nett.transactions where id = ${before.id} for update`,
    );
    const remembered = outcome(
      asUser(o.user, async (ctx) => ai.rememberProposal(ctx, { proposalId: explained.proposalId }), {
        now: minutesLater(2),
      }),
    );
    try {
      await blockedBy(hold.pid);
      const later = await asUser(o.user, async (ctx) => anotherBill(ctx, { minor: 700_000 }), {
        now: minutesLater(3),
      });
      hold.release();
      await expect(remembered).resolves.toBe('ok');
      const filled = await testSql()<{ question_id: string }[]>`
        select question_id from nett.ai_proposals
        where owner_id = ${o.user.userId} and source = 'memory' and status = 'open'
          and question_id in (${before.question}, ${later.question})`;
      expect(filled.map((row) => row.question_id)).toStrictEqual([before.question]);
    } finally {
      hold.release();
      await hold.done;
      await remembered;
    }
  });

  it('locks the payment before a receipt auto-joins a question Remember is preparing', async () => {
    const o = await owner('ai-race-receipt');
    const next = await asUser(o.user, async (ctx) => anotherBill(ctx, { minor: 700_000 }), { now: NOW });
    const explained = await aiUseCases().explainQuestion(
      testSql(),
      explainCaller(webActor(o.user)),
      scriptedModel(halfWithAma).ports,
      { questionId: o.world.billQuestion, text: 'Ama owes me half', now: NOW },
    );
    await asUser(o.user, async (ctx) => ai.confirmProposal(ctx, { proposalId: explained.proposalId }), {
      now: NOW,
    });

    const held = await holdRows(
      async (tx) => tx`select 1 from nett.transactions where id = ${next.id} for no key update`,
    );
    const remembering = outcome(
      asUser(o.user, async (ctx) => ai.rememberProposal(ctx, { proposalId: explained.proposalId }), {
        now: minutesLater(2),
      }),
    );
    let attaching: Promise<string> | undefined;
    try {
      const rememberPid = await blockedBy(held.pid);
      attaching = outcome(
        asUser(o.user, async (ctx) => entries.attachReceipt(ctx, hostingReceipt(1)), {
          now: minutesLater(2),
        }),
      );
      await blockedBy(rememberPid);
      held.release();
      await expect(Promise.all([remembering, attaching])).resolves.toStrictEqual(['ok', 'ok']);
      const state = one(
        await testSql()<{ receipts: number; prefill: number }[]>`
        select (select count(*)::int from nett.evidence where transaction_id = ${next.id} and role = 'receipt') as receipts,
          (select count(*)::int from nett.ai_proposals
            where question_id = ${next.question} and source = 'memory' and status = 'open') as prefill`,
      );
      expect(state).toStrictEqual({ receipts: 1, prefill: 1 });
    } finally {
      held.release();
      await held.done;
      await Promise.all([remembering, attaching]);
    }
  });

  it('uses the second eligible payment when concurrent receipts both prefer the first', async () => {
    const user = await createTestUser('ai-race-two-receipts');
    users.push(user);
    const created = await asUser(
      user,
      async (ctx) => {
        const input = {
          description: 'Sample Hosting',
          merchant: 'Sample Hosting',
          direction: 'out',
          amount: { minor: 700_000, currency: 'LKR' },
        } as const;
        const first = await entries.addTransaction(ctx, { ...input, date: '2026-11-29' });
        const second = await entries.addTransaction(ctx, { ...input, date: '2026-11-28' });
        return [first.id, second.id];
      },
      { now: NOW },
    );
    const held = await holdRows(
      async (tx) =>
        tx`select id from nett.transactions where id = any(${created}::uuid[]) order by id for no key update`,
    );
    const attach = async (marker: number) =>
      asUser(user, async (ctx) => entries.attachReceipt(ctx, hostingReceipt(marker)), {
        now: minutesLater(2),
      });
    const first = outcome(attach(2));
    let second: Promise<string> | undefined;
    try {
      const firstPid = await blockedBy(held.pid);
      second = outcome(attach(3));
      await blockedBy(firstPid);
      held.release();
      await expect(Promise.all([first, second])).resolves.toStrictEqual(['ok', 'ok']);
      const receipts = await testSql()<{ transaction_id: string }[]>`
        select transaction_id from nett.evidence where owner_id = ${user.userId} and role = 'receipt' order by transaction_id`;
      expect(receipts.map((row) => row.transaction_id)).toStrictEqual(created.toSorted());
    } finally {
      held.release();
      await held.done;
      await Promise.all([first, second]);
    }
  });

  it('holds the hourly rate for calls made at the same moment', async () => {
    const o = await owner('ai-race-rate');
    // 29 calls in the last hour: room for exactly one more.
    await asUser(o.user, async (ctx) => {
      for (let i = 0; i < 29; i += 1) {
        // oxlint-disable-next-line no-await-in-loop -- rows one by one
        await ctx.tx`
          insert into nett.ai_calls (kind, model, prompt_version, price_version, started_at, latency_ms, outcome)
          values ('explanation', 'gpt-6-luna', 'explain-1', 'draft-2026-12', ${minutesLater(-50 + i)}, 1, 'ok')`;
      }
    });
    // Three calls at once. Each waits inside the model until all three are inside; if the rate lets
    // only one through, that one gives up waiting and fails as the port does.
    const ports = rendezvousModel(3, {
      inside: async () => pause(0),
      script: halfWithAma,
      waitMs: 3000,
    });
    const uc = aiUseCases();
    await Promise.all(
      [0, 1, 2].map(async () =>
        outcome(
          uc.explainQuestion(testSql(), explainCaller(webActor(o.user)), ports, {
            questionId: o.world.billQuestion,
            text: 'Ama owes me half',
            now: NOW,
          }),
        ),
      ),
    );
    const [calls] = await testSql()<{ n: number }[]>`
      select count(*)::int as n from nett.ai_calls
      where owner_id = ${o.user.userId} and kind = 'explanation' and started_at > ${minutesLater(-60)}`;
    expect(calls?.n).toBeLessThanOrEqual(30);
  });
});
