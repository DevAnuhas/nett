/**
 * The estimate vectors (onboarding-estimate-vectors.ts) and the shared file the iPhone app runs
 * (fixtures/onboarding-estimate.json, docs/onboarding.md §3): every vector holds, the file is exactly
 * what the export script writes, and the vectors cover every case the contract promises.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- reads the committed fixture, as the iPhone app does
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  ESTIMATE_VECTORS_FILE,
  renderEstimateVectors,
  wrongEstimateVectors,
} from '../../../scripts/export-onboarding-vectors.ts';
import { INSTITUTIONS } from '../src/institutions.ts';
import { estimateSafeToSpend, MAX_PICTURE_AMOUNT, parsePicture } from '../src/onboarding.ts';
import type { MonthlyItem } from '../src/onboarding.ts';
import { ESTIMATE_VECTORS } from '../src/onboarding-estimate-vectors.ts';
import type { EstimateVector } from '../src/onboarding-estimate-vectors.ts';
import { localDate } from '../src/planning/index.ts';

const cases = ESTIMATE_VECTORS.map((v) => [v.why, v] as const);

describe('the estimate vectors', () => {
  it.each(cases)('%s', (_, v) => {
    expect(estimateSafeToSpend(v.picture, { today: new Date(v.today), timeZone: v.timeZone })).toStrictEqual(
      v.expected,
    );
  });

  it.each(cases)('%s: a picture parsePicture accepts as it is', (_, v) => {
    expect(parsePicture(v.picture, INSTITUTIONS)).toStrictEqual({ ok: true, picture: v.picture });
  });

  it.each(cases)('%s: a moment written as one UTC instant', (_, v) => {
    expect(new Date(v.today).toISOString()).toBe(v.today);
  });

  it('says why once for each', () => {
    expect(new Set(ESTIMATE_VECTORS.map((v) => v.why)).size).toBe(ESTIMATE_VECTORS.length);
  });

  it('all hold, by the export script’s own check', () => {
    expect(wrongEstimateVectors(ESTIMATE_VECTORS)).toStrictEqual([]);
  });
});

/** The first vector, to break in one way at a time. */
function first(): EstimateVector {
  const [vector] = ESTIMATE_VECTORS;
  if (vector === undefined) throw new Error('no vectors');
  return vector;
}

async function readFixture(): Promise<string> {
  return readFile(ESTIMATE_VECTORS_FILE, 'utf8');
}

describe('the export script', () => {
  it('refuses a vector the function disagrees with', () => {
    expect(wrongEstimateVectors([{ ...first(), expected: { state: 'no_salary' } }])).toStrictEqual([
      expect.stringContaining('estimateSafeToSpend gives'),
    ]);
  });

  it('refuses a vector whose picture parsePicture refuses', () => {
    expect(wrongEstimateVectors([{ ...first(), picture: { ...first().picture, payday: 32 } }])).toStrictEqual(
      [expect.stringContaining('its picture is refused')],
    );
  });

  it('refuses a moment written any other way, which another platform could read differently', () => {
    for (const today of ['2027-02-28T12:00:00', '2027-02-28', '2027-02-28T06:30:00Z', 'soon']) {
      expect(wrongEstimateVectors([{ ...first(), today }])).toStrictEqual([
        expect.stringContaining('today must be'),
      ]);
    }
  });
});

describe('onboarding-estimate.json', () => {
  it('is what the export script writes (after changing a vector: bun scripts/export-onboarding-vectors.ts)', async () => {
    await expect(readFixture()).resolves.toBe(renderEstimateVectors());
  });

  it('is a lossless copy of the vectors: reading it back gives every one unchanged', async () => {
    const text = await readFixture();
    expect(JSON.parse(text)).toStrictEqual({ vectors: ESTIMATE_VECTORS });
  });

  it('holds only printable ASCII and newlines, so no character in it hides or turns text around', async () => {
    await expect(readFixture()).resolves.toMatch(/^[\u0020-\u007E\n]*$/u);
  });
});

const COLOMBO = 'Asia/Colombo';

/** The vector's estimate, or null for a vector with no figure. */
function figuresOf(v: EstimateVector) {
  return v.expected.state === 'estimate' ? v.expected : null;
}

function savingsOf(v: EstimateVector): MonthlyItem | undefined {
  return v.picture.monthly.find((item) => item.kind === 'savings');
}

/** The vector's moment, `shift` milliseconds on. */
function momentOf(v: EstimateVector, shift = 0): Date {
  return new Date(new Date(v.today).getTime() + shift);
}

/** The calendar date of the vector's moment in a zone, as Intl reads the zone (any case, offsets too). */
function dateIn(v: EstimateVector, zone: string, shift = 0): string {
  return localDate(momentOf(v, shift), zone);
}

/** The name Intl writes for a zone, or null when it does not know it. */
function intlName(zone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Intl knows the zone but writes it in other letter case ('utc' as 'UTC'). */
function isCaseSlip(zone: string): boolean {
  const written = intlName(zone);
  return written !== null && written !== zone && written.toLowerCase() === zone.toLowerCase();
}

/** UTC, GMT or an Area/Location name: the only shapes the estimate reads (D-196). */
function isNameShaped(zone: string): boolean {
  return zone === 'UTC' || zone === 'GMT' || /^[A-Za-z][\w+-]*(?:\/[A-Za-z][\w+-]*)+$/u.test(zone);
}

/** A zone name the estimate reads as given: name-shaped, known to Intl, in this letter case. */
function isExactName(zone: string): boolean {
  return isNameShaped(zone) && intlName(zone) !== null && !isCaseSlip(zone);
}

/** A zone's offset from UTC in minutes at noon UTC on a day. */
function offsetOn(date: string, zone: string): number {
  const name = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(new Date(`${date}T12:00:00.000Z`))
    .find((part) => part.type === 'timeZoneName')?.value;
  const match = /^GMT(?<sign>[+-])(?<h>\d{2}):(?<m>\d{2})$/u.exec(name ?? '')?.groups;
  if (match === undefined) return 0;
  return (match.sign === '-' ? -1 : 1) * (Number(match.h) * 60 + Number(match.m));
}

/** Whether a payday on a given day of the month falls on `date` in a vector (as its last or next payday). */
function paydayFallsOn(payday: number, date: string) {
  return (v: EstimateVector): boolean => {
    const f = figuresOf(v);
    return v.picture.payday === payday && f !== null && (f.lastPayday === date || f.nextPayday === date);
  };
}

/** A vector whose cycle runs across a clock change in its zone, forward (spring) or back (autumn). */
function cycleAcrossClockChange(direction: 1 | -1) {
  return (v: EstimateVector): boolean => {
    const f = figuresOf(v);
    if (f === null || !isExactName(v.timeZone)) return false;
    const change = offsetOn(f.nextPayday, v.timeZone) - offsetOn(f.lastPayday, v.timeZone);
    return Math.sign(change) === direction;
  };
}

/** A vector whose days left, from today to the next payday, run across a clock change, forward or back. */
function daysLeftAcrossClockChange(direction: 1 | -1) {
  return (v: EstimateVector): boolean => {
    const f = figuresOf(v);
    if (f === null || !isExactName(v.timeZone)) return false;
    const change = offsetOn(f.nextPayday, v.timeZone) - offsetOn(dateIn(v, v.timeZone), v.timeZone);
    return Math.sign(change) === direction;
  };
}

/** The offset Swift reads a fixed offset written as a name ('GMT+5', 'UTC-03:30') as, else null. */
function offsetOfName(zone: string): string | null {
  const match = /^(?:GMT|UTC)(?<sign>[+-])(?<h>\d{1,2})(?::?(?<m>\d{2}))?$/u.exec(zone)?.groups;
  if (match === undefined) return null;
  return `${match.sign}${(match.h ?? '').padStart(2, '0')}:${match.m ?? '00'}`;
}

/** Abbreviations Swift and V8 read through ICU, and the zone each stands for there. */
const ABBREVIATIONS: ReadonlyMap<string, string> = new Map([
  ['PST', 'America/Los_Angeles'],
  ['IST', 'Asia/Kolkata'],
]);

/** A vector read in a zone the estimate does not know, whose own reading would give another date. */
function readsAsColombo(zone: (name: string) => boolean) {
  return (v: EstimateVector): boolean =>
    zone(v.timeZone) && intlName(v.timeZone) !== null && dateIn(v, v.timeZone) !== dateIn(v, COLOMBO);
}

const THIRTY_DAY_MONTH_END = /^\d{4}-(?:04|06|09|11)-30$/u;
const OFFSET = /^[+-]\d{2}:\d{2}$/u;

/**
 * Every case docs/onboarding.md §3 says the vectors include, each a test that at least one vector is
 * that case. Removing the last vector of a case fails `bun run test`.
 */
const PROMISED: readonly (readonly [string, (v: EstimateVector) => boolean])[] = [
  ['payday 29 in a common February', paydayFallsOn(29, '2027-02-28')],
  ['payday 30 in a common February', paydayFallsOn(30, '2027-02-28')],
  ['payday 31 in a common February', paydayFallsOn(31, '2027-02-28')],
  ['payday 29 in a leap February', paydayFallsOn(29, '2028-02-29')],
  ['payday 30 in a leap February', paydayFallsOn(30, '2028-02-29')],
  ['payday 31 in a leap February', paydayFallsOn(31, '2028-02-29')],
  [
    'payday 31 in a 30-day month',
    (v) => {
      const f = figuresOf(v);
      return v.picture.payday === 31 && f !== null && THIRTY_DAY_MONTH_END.test(f.nextPayday);
    },
  ],
  [
    'today is payday',
    (v) => {
      const f = figuresOf(v);
      return f !== null && f.daysLeft === f.cycleDays;
    },
  ],
  [
    'the day before payday',
    (v) => {
      const f = figuresOf(v);
      return f !== null && f.daysLeft === 1;
    },
  ],
  [
    'the day after payday',
    (v) => {
      const f = figuresOf(v);
      return f !== null && f.daysLeft === f.cycleDays - 1;
    },
  ],
  [
    'a negative leftover',
    (v) => {
      const f = figuresOf(v);
      return f !== null && f.leftover.minor < 0;
    },
  ],
  [
    'savings at 100 %',
    (v) => {
      const savings = savingsOf(v);
      return savings !== undefined && 'percentBp' in savings && savings.percentBp === 10_000;
    },
  ],
  [
    'savings fixed at the whole salary',
    (v) => {
      const savings = savingsOf(v);
      return (
        v.picture.salary !== null &&
        savings !== undefined &&
        'amount' in savings &&
        savings.amount.minor === v.picture.salary.minor
      );
    },
  ],
  ['the largest salary', (v) => v.picture.salary?.minor === MAX_PICTURE_AMOUNT.minor],
  [
    'twenty monthly items at the largest amount',
    (v) =>
      v.picture.monthly.length === 20 &&
      v.picture.monthly.every((item) => 'amount' in item && item.amount.minor === MAX_PICTURE_AMOUNT.minor),
  ],
  [
    'midnight in Colombo read in Colombo, where UTC is still the day before',
    (v) =>
      v.timeZone === COLOMBO &&
      dateIn(v, COLOMBO) !== dateIn(v, COLOMBO, -1) &&
      dateIn(v, COLOMBO) !== dateIn(v, 'UTC'),
  ],
  [
    'a millisecond before midnight in Colombo, read in Colombo',
    (v) => v.timeZone === COLOMBO && dateIn(v, COLOMBO) !== dateIn(v, COLOMBO, 1),
  ],
  [
    'midnight in Colombo read in UTC',
    (v) => v.timeZone === 'UTC' && dateIn(v, COLOMBO) !== dateIn(v, COLOMBO, -1),
  ],
  [
    'a zone behind UTC, on an earlier date than UTC and Colombo',
    (v) => isExactName(v.timeZone) && dateIn(v, v.timeZone) < dateIn(v, 'UTC'),
  ],
  [
    'a zone ahead of Colombo, on a later date than Colombo and UTC',
    (v) => isExactName(v.timeZone) && dateIn(v, v.timeZone) > dateIn(v, COLOMBO),
  ],
  ['a cycle across a clock change forward', cycleAcrossClockChange(1)],
  ['a cycle across a clock change back', cycleAcrossClockChange(-1)],
  ['days left across a clock change forward', daysLeftAcrossClockChange(1)],
  ['days left across a clock change back', daysLeftAcrossClockChange(-1)],
  [
    'a zone that puts the moment in another year than UTC',
    (v) => isExactName(v.timeZone) && dateIn(v, v.timeZone).slice(0, 4) !== v.today.slice(0, 4),
  ],
  ['a zone name in the wrong letter case, read as Colombo', readsAsColombo((zone) => isCaseSlip(zone))],
  [
    'an offset behind UTC, read as Colombo',
    readsAsColombo((zone) => OFFSET.test(zone) && zone.startsWith('-')),
  ],
  [
    'an offset ahead of UTC, read as Colombo',
    readsAsColombo((zone) => OFFSET.test(zone) && zone.startsWith('+')),
  ],
  [
    'a fixed offset written as a GMT or UTC name, read as Colombo, where Swift would read another date',
    (v) => {
      const offset = offsetOfName(v.timeZone);
      return offset !== null && dateIn(v, offset) !== dateIn(v, COLOMBO);
    },
  ],
  [
    'an abbreviation, read as Colombo, where Swift would read another date',
    (v) => {
      const zone = ABBREVIATIONS.get(v.timeZone);
      return zone !== undefined && dateIn(v, zone) !== dateIn(v, COLOMBO);
    },
  ],
  [
    'a one-word legacy name every engine knows, read as Colombo',
    readsAsColombo((zone) => /^[A-Z][a-z]+$/u.test(zone)),
  ],
  ['no zone at all, read as Colombo', (v) => v.timeZone === ''],
  [
    'a zone name no database knows, read as Colombo',
    (v) => v.timeZone !== '' && intlName(v.timeZone) === null,
  ],
  ['no salary', (v) => v.expected.state === 'no_salary'],
];

function noSalaryVector(): EstimateVector {
  const vector = ESTIMATE_VECTORS.find((v) => v.expected.state === 'no_salary');
  if (vector === undefined) throw new Error('no vector without a salary');
  return vector;
}

describe('the vectors cover what the contract promises', () => {
  it.each(PROMISED)('%s', (_, promised) => {
    expect(ESTIMATE_VECTORS.some((v) => promised(v))).toBe(true);
  });

  it('counts a vector with no figure for no case about figures', () => {
    const aboutFigures = [
      'today is payday',
      'the day before payday',
      'the day after payday',
      'a negative leftover',
    ];
    const answers = PROMISED.filter(([name]) => aboutFigures.includes(name)).map(([name, promised]) => [
      name,
      promised(noSalaryVector()),
    ]);
    expect(answers).toStrictEqual(aboutFigures.map((name) => [name, false]));
  });
});
