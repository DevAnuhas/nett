/**
 * The news sync's invariants, model-checked (docs/email.md "The sync's contract"): seeded random
 * histories of people opting in and out (onboarding, Settings, one-click, the footer), changing and
 * merging addresses, unsubscribing at Resend (webhook on time, late or lost), deleting accounts, and
 * pushes, confirmations and job runs whose Resend calls land, land late, are refused, lose their
 * answers or stop, all interleaved; then quiescence and the checks in model/check.ts. A failing seed
 * prints its history as a script; scripts that once failed are kept below as fixed cases.
 *
 * Isolation: each history is one rolled-back admin transaction on a 1990 clock (jobs-kit.ts), with
 * its own people and addresses, so nothing outlives it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql, TxSql } from '../../../src/db.ts';
import { inRollback } from '../billing/kit.ts';
import { supabaseAdminSql } from '../helpers.ts';
import { FIXED_HISTORIES } from './model/fixed.ts';
import { quiesce, violations } from './model/check.ts';
import { chanceOf } from './model/chance.ts';
import { runStep } from './model/steps.ts';
import { FATES, newWorld } from './model/world.ts';
import type { Delivery, Step, World } from './model/world.ts';

/** Histories per run, steps per history, and histories per test (each test stays well inside 5 s). */
const HISTORIES = 200;
const STEPS = 15;
const PER_TEST = 20;
/** The first seed; a run covers BASE_SEED to BASE_SEED + HISTORIES - 1. */
const BASE_SEED = 20_261_210;

function pickOf<T>(rand: () => number, items: readonly T[]): T {
  const item = items[Math.floor(rand() * items.length)];
  if (item === undefined) throw new RangeError('pick from nothing');
  return item;
}

const DELIVERIES: readonly Delivery[] = ['onTime', 'late', 'lost'];
/** How often each fate is picked: mostly fine, often not. */
const FATE_BAG = ['ok', 'ok', 'ok', 'ok', ...FATES] as const;

/** The next step, from what the world holds now (a release only when a call is parked). */
function nextStep(world: World, rand: () => number): Step {
  const person = Math.floor(rand() * world.persons.length);
  const roll = rand();
  if (world.parked.length > 0 && roll < 0.35) {
    return { do: 'release', index: Math.floor(rand() * world.parked.length), fate: pickOf(rand, FATE_BAG) };
  }
  const kinds = [
    'optIn',
    'optIn',
    'optOut',
    'optOut',
    'footer',
    'footer',
    'oneClick',
    'readdress',
    'resendUnsubscribe',
    'resendUnsubscribe',
    'push',
    'push',
    'push',
    'job',
    'deletions',
    'deleteAccount',
    'deliverLate',
  ] as const;
  const kind = pickOf(rand, kinds);
  switch (kind) {
    case 'footer': {
      return { do: 'footer', person, address: Math.floor(rand() * 2) };
    }
    case 'oneClick':
    case 'push': {
      return { do: kind, person, footer: rand() < 0.4 };
    }
    case 'resendUnsubscribe': {
      return { do: kind, person, address: Math.floor(rand() * 2), delivery: pickOf(rand, DELIVERIES) };
    }
    case 'job':
    case 'deletions':
    case 'deliverLate': {
      return { do: kind };
    }
    case 'optIn':
    case 'optOut':
    case 'readdress':
    case 'deleteAccount': {
      return { do: kind, person };
    }
    default: {
      throw new TypeError('unknown step kind');
    }
  }
}

interface Outcome {
  seed: number;
  script: Step[];
  log: string[];
  violations: string[];
}

/** Plays one history (generated from `seed`, or the given script), then quiesces and checks. */
async function history(admin: Sql, seed: number, script: Step[] | null): Promise<Outcome> {
  return inRollback(
    async (tx: TxSql) => {
      const world = await newWorld(tx, seed);
      const rand = chanceOf(seed + 1);
      const played: Step[] = [];
      for (let i = 0; i < (script?.length ?? STEPS); i += 1) {
        const step = script?.[i] ?? nextStep(world, rand);
        played.push(step);
        // oxlint-disable-next-line no-await-in-loop -- a history is a sequence
        world.log.push(await runStep(world, step));
      }
      const stuck = await quiesce(world);
      const found = [...(stuck === null ? [] : [stuck]), ...(await violations(world))];
      return { seed, script: played, log: world.log, violations: found };
    },
    { sql: admin },
  );
}

/** The failures among a batch of seeds, each with its script and log for a fixed case. */
async function failuresAmong(admin: Sql, seeds: readonly number[]): Promise<string[]> {
  const failed: string[] = [];
  for (const seed of seeds) {
    // oxlint-disable-next-line no-await-in-loop -- one history at a time, each its own transaction
    const outcome = await history(admin, seed, null);
    if (outcome.violations.length > 0) {
      failed.push(
        [
          `seed ${String(seed)}: ${outcome.violations.join('; ')}`,
          `  script: ${JSON.stringify(outcome.script)}`,
          ...outcome.log.map((line, i) => `  ${String(i + 1)}. ${line}`),
        ].join('\n'),
      );
    }
  }
  return failed;
}

const BATCHES = Array.from({ length: HISTORIES / PER_TEST }, (_, b) =>
  Array.from({ length: PER_TEST }, (__, i) => BASE_SEED + b * PER_TEST + i),
);

describe('news sync: the model', () => {
  let admin: Sql;

  beforeAll(() => {
    admin = supabaseAdminSql();
  });

  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  it.each(BATCHES.map((seeds) => ({ seeds, from: seeds[0], to: seeds.at(-1) })))(
    'keeps the contract over seeds $from to $to',
    async ({ seeds }) => {
      await expect(failuresAmong(admin, seeds)).resolves.toStrictEqual([]);
    },
  );

  it.each(FIXED_HISTORIES)(
    'keeps the contract in a history that once broke it: $name',
    async ({ seed, script }) => {
      const outcome = await history(admin, seed, script);
      expect(outcome.violations).toStrictEqual([]);
    },
  );
});
