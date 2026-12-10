/**
 * The news sync's model test, part 1: a world (people with accounts and addresses, the real SQL in
 * one rolled-back transaction on a 1990 clock, a fake Resend), its clock and its flows. The steps a
 * history is made of are in steps.ts, the checks in check.ts.
 *
 * Every step that reaches Resend runs as a flow (a push, a confirmation, a one-click, a job run)
 * that parks on each Resend call until a `release` step gives the call its fate: applied now, later
 * or never, and answered ok, lost, refused or stopped. A history is data (a list of steps), so a
 * failing one prints as a script and replays as a fixed case.
 *
 * Time keeps the bounds real systems keep (docs/email.md "The sync's contract"): a step is 10
 * seconds; a client gives up on a call after 90 seconds (a call still parked then gets a give-up
 * fate); Resend finishes a request within 120 seconds of receiving it (a late effect lands by then);
 * and a deletion by address waits 2 minutes (as the trigger queues it).
 */
import type { Sql, TxSql } from '../../../../src/db.ts';
import type { NewsJobDeps } from '../../../../src/news/jobs.ts';
import { ResendError } from '../../../../src/news/resend.ts';
import { applyResendEvent } from '../../../../src/news/webhook.ts';
import { contactIds, fakeResend } from '../../../support/resend-fake.ts';
import type { CallFate, FakeCall, FakeResend } from '../../../support/resend-fake.ts';
import { at, poolOf } from '../jobs-kit.ts';
import { LINKS, TOKEN_SECRET, emailHash } from '../kit.ts';
import { chanceOf } from './chance.ts';

/** How one parked Resend call goes. */
export const FATES = [
  'ok',
  'lostApplied',
  'lostUnapplied',
  'refused',
  'late',
  'stopApplied',
  'stopUnapplied',
] as const;
export type Fate = (typeof FATES)[number];

export type Delivery = 'onTime' | 'late' | 'lost';

/** One step of a history. People and addresses are indexes; a release names a parked call by index. */
export type Step =
  | { do: 'optIn' | 'optOut' | 'readdress' | 'deleteAccount'; person: number }
  | { do: 'footer'; person: number; address: number }
  | { do: 'oneClick'; person: number; footer: boolean }
  | { do: 'resendUnsubscribe'; person: number; address: number; delivery: Delivery }
  | { do: 'push'; person: number; footer: boolean }
  | { do: 'job' | 'deletions' | 'deliverLate' }
  | { do: 'release'; index: number; fate: Fate };

export interface Person {
  userId: string;
  addresses: readonly [string, string];
  account: 'live' | 'deleted';
  /** Which of the two addresses the account holds now. */
  current: 0 | 1;
}

/** An unsubscribe the person made at Resend (from a Broadcast), for the checks. */
export interface ResendAct {
  email: string;
  at: Date;
  delivery: Delivery;
  /**
   * The last time Nett surely held the contact subscribed then (unsubscribedByPerson), or null when it
   * could not tell this act from its own: with the webhook lost, a later subscribe of the person
   * before this act (in any record that ends up holding the address) is docs/email.md's one gap.
   */
  confirmedAt: Date | null;
  /**
   * The records the act was about: every subscriber that stored the contact or had the address then,
   * each named by its latest consent row (consent rows follow a record through a merge).
   */
  subjects: string[];
}

interface Parked {
  call: FakeCall;
  resolve: (fate: CallFate) => void;
  /** When the call was sent (world.ms). */
  since: number;
}

interface Flow {
  label: string;
  done: boolean;
  ended: Promise<void>;
}

export interface World {
  tx: TxSql;
  sql: Sql;
  resend: FakeResend;
  ms: number;
  persons: Person[];
  /** Every address in the world by its hash (footer rows keep only the hash). */
  byHash: Map<string, string>;
  log: string[];
  flows: Flow[];
  parked: Parked[];
  waiters: (() => void)[];
  lateWebhooks: { email: string; contactId: string; at: Date }[];
  /** Effects Resend applies after the caller's answer, each with its call and when it lands (world.ms). */
  lateEffects: { at: number; call: FakeCall; effect: () => void }[];
  /** Fates of calls the clients gave up on, and when late effects land: seeded apart from the steps. */
  chance: () => number;
  resendActs: ResendAct[];
  /** Errors no step should raise. */
  errors: string[];
  deliveries: number;
}

/** One step of a history. */
export const STEP_MS = 10_000;
/** A client gives up on a call after this. */
const GIVE_UP_MS = 90_000;
/** Resend finishes a request within this of receiving it. */
const FINISH_MS = 120_000;

/** The fates a client's giving up can end in. */
const GIVE_UPS = ['lostApplied', 'lostUnapplied', 'late', 'stopApplied', 'stopUnapplied'] as const;

export function now(world: World): Date {
  return at(world.ms);
}

export function newsDepsOf(world: World): NewsJobDeps & { sql: Sql; now: () => Date } {
  return {
    sql: world.sql,
    resend: world.resend,
    tokenSecret: TOKEN_SECRET,
    dailyCap: 10_000,
    links: LINKS,
    now: () => now(world),
  };
}

function quiet(world: World): boolean {
  return world.flows.filter((f) => !f.done).length === world.parked.length;
}

function wake(world: World): void {
  if (!quiet(world)) return;
  for (const resolve of world.waiters.splice(0)) resolve();
}

/** Waits until every flow has parked on a Resend call or ended. */
export async function settle(world: World): Promise<void> {
  while (!quiet(world)) {
    // oxlint-disable-next-line no-await-in-loop, promise/avoid-new -- woken when a flow parks or ends
    await new Promise<void>((resolve) => {
      world.waiters.push(resolve);
    });
  }
}

/** Runs a flow to its end: an error no flow should raise is recorded for the checks. */
async function runFlow(world: World, flow: Flow, run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (error) {
    world.errors.push(
      `${flow.label}: ${error instanceof Error ? `${error.name}: ${error.message}` : 'unknown'}`,
    );
  } finally {
    flow.done = true;
    wake(world);
  }
}

/** Starts a flow beside the others: it runs until it parks on a Resend call or ends. */
export function startFlow(world: World, label: string, run: () => Promise<unknown>): void {
  const flow: Flow = { label, done: false, ended: Promise.resolve() };
  world.flows.push(flow);
  flow.ended = runFlow(world, flow, run);
}

const FATE_OF: Record<Fate, () => CallFate> = {
  ok: () => ({ applies: 'now', answer: 'ok' }),
  lostApplied: () => ({ applies: 'now', answer: new ResendError('timeout') }),
  lostUnapplied: () => ({ applies: 'never', answer: new ResendError('timeout') }),
  refused: () => ({
    applies: 'never',
    answer: new ResendError('http', { status: 422, resendName: 'validation_error' }),
  }),
  late: () => ({ applies: 'later', answer: new ResendError('timeout') }),
  stopApplied: () => ({ applies: 'now', answer: new ResendError('aborted') }),
  stopUnapplied: () => ({ applies: 'never', answer: new ResendError('aborted') }),
};

/** Releases a parked call with its fate, then waits for the flows to park or end again. */
export async function release(world: World, index: number, fate: Fate): Promise<string> {
  const [parked] = world.parked.splice(index, 1);
  if (parked === undefined) return `release #${String(index)}: nothing parked there`;
  parked.resolve(FATE_OF[fate]());
  await settle(world);
  // A late effect lands some time after the answer, within FINISH_MS of the request.
  for (const effect of world.resend.late.splice(0)) {
    const window = Math.max(0, parked.since + FINISH_MS - world.ms);
    world.lateEffects.push({ at: world.ms + Math.ceil(world.chance() * window), call: parked.call, effect });
  }
  return `release ${parked.call.op} ${parked.call.key}: ${fate}`;
}

/** What the clock brings: late effects that land now, and calls whose clients give up now. */
export async function timePasses(world: World): Promise<string[]> {
  const lines: string[] = [];
  for (const late of world.lateEffects.filter((l) => l.at <= world.ms)) {
    late.effect();
    lines.push('late effect lands');
  }
  world.lateEffects = world.lateEffects.filter((l) => l.at > world.ms);
  for (let i = world.parked.length - 1; i >= 0; i -= 1) {
    const parked = world.parked[i];
    if (parked !== undefined && parked.since + GIVE_UP_MS <= world.ms) {
      const fate = GIVE_UPS[Math.floor(world.chance() * GIVE_UPS.length)] ?? 'lostUnapplied';
      // oxlint-disable-next-line no-await-in-loop -- one give-up at a time, as the clients time out
      lines.push(`${await release(world, i, fate)} (gave up)`);
    }
  }
  return lines;
}

export async function newWorld(tx: TxSql, seed: number, people = 2): Promise<World> {
  const resend = fakeResend({ ids: contactIds(seed.toString(16).padStart(8, '0').slice(-8)) });
  const world: World = {
    tx,
    sql: poolOf(tx),
    resend,
    ms: 0,
    persons: [],
    byHash: new Map(),
    log: [],
    flows: [],
    parked: [],
    waiters: [],
    lateWebhooks: [],
    lateEffects: [],
    chance: chanceOf(seed),
    resendActs: [],
    errors: [],
    deliveries: 0,
  };
  resend.fate = async (call) =>
    // oxlint-disable-next-line promise/avoid-new -- parked until a release step gives it its fate
    new Promise<CallFate>((resolve) => {
      world.parked.push({ call, resolve, since: world.ms });
      wake(world);
    });
  const tag = crypto.randomUUID().slice(0, 8);
  for (let i = 0; i < people; i += 1) {
    const addressOf = (j: number): string => `model-${tag}-p${String(i)}-${String(j)}@nett.test`;
    const addresses: [string, string] = [addressOf(0), addressOf(1)];
    const userId = crypto.randomUUID();
    // oxlint-disable-next-line no-await-in-loop -- a few people, one after another
    await tx`insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data,
      raw_user_meta_data, created_at, updated_at)
      values (${userId}, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', ${addresses[0]},
              ${at(0)}, '{}', '{}', ${at(0)}, ${at(0)})`;
    world.persons.push({ userId, addresses, account: 'live', current: 0 });
    for (const email of addresses) {
      // oxlint-disable-next-line no-await-in-loop -- two addresses
      world.byHash.set(await emailHash(email), email);
    }
  }
  return world;
}

/** Resend's webhook for an unsubscribe at Resend, delivered now. */
export async function deliver(
  world: World,
  hook: { email: string; contactId: string; at: Date },
): Promise<void> {
  world.deliveries += 1;
  await applyResendEvent(newsDepsOf(world), {
    deliveryId: `model_${String(world.deliveries)}`,
    kind: 'unsubscribed',
    contactId: hook.contactId,
    emails: [hook.email],
    at: hook.at,
  });
}

/** Late effects and webhooks land, every parked call is answered ok, and Resend stops failing. */
export async function drain(world: World): Promise<string | null> {
  for (const late of world.lateEffects.splice(0)) late.effect();
  for (let i = 0; i < 100 && world.parked.length > 0; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one call at a time, as the flows make them
    await release(world, 0, 'ok');
  }
  if (world.parked.length > 0) return 'flows kept calling Resend after 100 answers';
  for (const late of world.lateEffects.splice(0)) late.effect();
  for (const hook of world.lateWebhooks.splice(0)) {
    // oxlint-disable-next-line no-await-in-loop -- in the order they were made
    await deliver(world, hook);
  }
  world.resend.fate = null;
  return null;
}
