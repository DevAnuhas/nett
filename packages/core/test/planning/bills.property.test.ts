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
const CASES_PER_SEED = 2000;

describe('upcomingBills over generated series', () => {
  it.each(BASE_SEEDS)(`holds every property over ${CASES_PER_SEED} series (base seed %i)`, (base) => {
    const found: string[] = [];
    for (let i = 0; i < CASES_PER_SEED; i += 1) {
      found.push(...violations(billCase(base * CASES_PER_SEED + i)));
    }
    expect(found.slice(0, 5)).toStrictEqual([]);
  });

  it.each(BASE_SEEDS)('covers every cadence under base seed %i, not one per seed', (base) => {
    const counts = cadenceCounts(Array.from({ length: CASES_PER_SEED }, (_, i) => base * CASES_PER_SEED + i));
    expect(Object.entries(counts).filter(([, cases]) => cases < CASES_PER_SEED / 8)).toStrictEqual([]);
  });
});
