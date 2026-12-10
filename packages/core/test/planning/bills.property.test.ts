/**
 * upcomingBills over thousands of generated series (bill-cases.ts, D-129): weekly, monthly,
 * quarterly and yearly schedules, random statement ends, missing, skipped, early and late payments,
 * read days and paydays. The lapsed walk's rules are checked as a whole, not one case at a time:
 * nothing is counted twice, a series alive by its payments (paid within its last period, or a date
 * paid within its own window and still within detection's tolerance after the next) always counts
 * what it owes before payday (a late bill included), and what counts does not drop from one day to
 * the next without a payment, a stop, or an unpaid date leaving the walk's two periods (engineering
 * call 2). A failure names the seed that replays it (`billCase(seed)`).
 */
import { describe, expect, it } from 'vitest';
import { billCase, cadenceCounts, violations } from './bill-cases.ts';

const BASE_SEEDS = [1, 20_261_209, 7_777_777] as const;
/** Each base seed's cases run in this many tests, so no one test carries all of them under load. */
const PARTS = 4;
const CASES_PER_PART = 500;
/** Whole parts by construction, so every slice replays from an integer seed. */
const CASES_PER_SEED = PARTS * CASES_PER_PART;

/** The seed that replays case `i` of a base seed. */
const seedOf = (base: number, i: number): number => base * CASES_PER_SEED + i;

/** Every [base seed, part] pair: the same cases per base seed, one part per test. */
const SLICES = BASE_SEEDS.flatMap((base) =>
  Array.from({ length: PARTS }, (_, part) => [base, part] as const),
);

describe('upcomingBills over generated series', () => {
  it.each(SLICES)(
    `holds every property over ${CASES_PER_PART} series (base seed %i, part %i)`,
    (base, part) => {
      const found: string[] = [];
      const first = part * CASES_PER_PART;
      for (let i = first; i < first + CASES_PER_PART; i += 1) {
        found.push(...violations(billCase(seedOf(base, i))));
      }
      expect(found.slice(0, 5)).toStrictEqual([]);
    },
  );

  it.each(BASE_SEEDS)('covers every cadence under base seed %i, not one per seed', (base) => {
    const counts = cadenceCounts(Array.from({ length: CASES_PER_SEED }, (_, i) => seedOf(base, i)));
    expect(Object.entries(counts).filter(([, cases]) => cases < CASES_PER_SEED / 8)).toStrictEqual([]);
  });
});
