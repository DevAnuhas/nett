/**
 * Demo workspace story, 1 Sep - 30 Nov 2026: everyday life across ComBank and Sampath with
 * recurring bills, USD subscriptions, a vehicle sale, a fixed deposit, monthly money-market
 * purchases, a home renovation project, ATM cash, a loan to a friend and repayments. Everyday
 * spending comes from a seeded generator, so the story is identical on every run.
 */
import { addDays } from '../../../../packages/core/src/parsers/shared/dates.ts';
import type { Minor } from '../../../../packages/core/src/types.ts';
import type { LocalStamp, QuestionAnswer } from '../model.ts';
import { EMPLOYER } from '../model.ts';
import {
  atm,
  combankInterestAndTax,
  feeRow,
  lkr,
  moneyIn,
  moneyOut,
  otp,
  ownTransferToSampath,
  purchase,
  sampathInterest,
  sampathServiceCharge,
  sampathSmsAlertFee,
} from '../events.ts';
import { Timeline, minor } from '../timeline.ts';
import { FIXED_CALENDAR } from '../calendar.ts';
import type { StoryCalendar } from '../calendar.ts';

/** The story's own first and last day; a StoryCalendar moves both. */
export const DEMO_STORY_DAYS = { first: '2026-09-01', last: '2026-11-30' } as const;

/** Park-Miller minimal standard generator: products stay below 2^47, exact in doubles. */
class Random {
  private state: number;

  constructor(seed: number) {
    this.state = seed;
  }

  next(): number {
    this.state = (this.state * 48_271) % 2_147_483_647;
    return this.state / 2_147_483_647;
  }

  pick<T>(items: readonly T[]): T {
    const item = items[Math.floor(this.next() * items.length)];
    if (item === undefined) throw new Error('pick from an empty list');
    return item;
  }

  /** Whole number in [min, max]. */
  int(min: number, max: number): number {
    return min + Math.floor(this.next() * (max - min + 1));
  }

  /** Amount in [min, max] minor units, rounded to `step` minor units. */
  amount(min: Minor, max: Minor, step: Minor): Minor {
    return Math.round(this.int(min, max) / step) * step;
  }
}

const cat = (category: string): QuestionAnswer => ({ type: 'categorize', category });
const at = (date: string, time: string): LocalStamp => ({ date, time });
const MONTHS = [
  { start: '2026-09-01', end: '2026-09-30', prev: ['2026-08-01', '2026-08-31'] },
  { start: '2026-10-01', end: '2026-10-31', prev: ['2026-09-01', '2026-09-30'] },
  { start: '2026-11-01', end: '2026-11-30', prev: ['2026-10-01', '2026-10-31'] },
] as const;
const RENOVATION = 'Home renovation';
const SHARED = ['Ama Perera', 'Kamal Silva', 'Nimal Fernando'] as const;

interface Everyday {
  name: string;
  bank: 'combank' | 'sampath';
  descriptor?: string;
  terminal?: string;
  answer: QuestionAnswer;
  range: [Minor, Minor];
  perWeek: number;
}

const EVERYDAY: readonly Everyday[] = [
  {
    name: 'SAMPLE SUPERMARKET',
    bank: 'combank',
    descriptor: 'SAMPLE SUPERMARKET NUGEGODA COLK',
    answer: cat('Groceries'),
    range: [250_000, 1_450_000],
    perWeek: 1.2,
  },
  {
    name: 'SAMPLE MARKET',
    bank: 'sampath',
    terminal: '40000011',
    answer: cat('Groceries'),
    range: [120_000, 640_000],
    perWeek: 1,
  },
  {
    name: 'SAMPLE CAFE',
    bank: 'combank',
    descriptor: 'SAMPLE CAFE COLOMBO 05 LK',
    answer: cat('Eating out'),
    range: [45_000, 210_000],
    perWeek: 1.5,
  },
  {
    name: 'SAMPLE KOTTU HUT',
    bank: 'sampath',
    terminal: '40000012',
    answer: cat('Eating out'),
    range: [90_000, 280_000],
    perWeek: 0.8,
  },
  {
    name: 'SAMPLE PIZZA',
    bank: 'combank',
    descriptor: 'SAMPLE PIZZA RAJAGIRIYA LK',
    answer: cat('Eating out'),
    range: [180_000, 520_000],
    perWeek: 0.4,
  },
  {
    name: 'SAMPLE RIDES',
    bank: 'combank',
    descriptor: 'SAMPLE RIDES COLOMBO 07 LK',
    answer: cat('Transport'),
    range: [38_000, 165_000],
    perWeek: 3,
  },
  {
    name: 'SAMPLE PHARMACY',
    bank: 'combank',
    descriptor: 'SAMPLE PHARMACY DEHIWALA LK',
    answer: cat('Health'),
    range: [60_000, 480_000],
    perWeek: 0.4,
  },
  {
    name: 'SAMPLE BOOKSHOP',
    bank: 'sampath',
    terminal: '40000013',
    answer: cat('Education'),
    range: [90_000, 750_000],
    perWeek: 0.2,
  },
];

const TIMES = [
  '07:42:10',
  '08:15:33',
  '10:05:21',
  '12:31:47',
  '13:12:05',
  '15:44:18',
  '18:20:52',
  '19:35:09',
  '20:48:30',
  '21:55:12',
];

function everyday(t: Timeline, rnd: Random, c: StoryCalendar): void {
  for (
    let storyDate: string = DEMO_STORY_DAYS.first;
    storyDate <= DEMO_STORY_DAYS.last;
    storyDate = addDays(storyDate, 1)
  ) {
    const date = c.d(storyDate);
    for (const e of EVERYDAY) {
      if (rnd.next() >= e.perWeek / 7) continue;
      const amount = rnd.amount(e.range[0], e.range[1], e.bank === 'combank' ? 5 : 1);
      const when = at(date, rnd.pick(TIMES));
      const missed = e.bank === 'combank' && rnd.next() < 0.12;
      const lag = e.bank === 'combank' ? rnd.int(0, 3) : 0;
      purchase(t, {
        bank: e.bank,
        at: when,
        name: e.name,
        ...(e.descriptor === undefined ? {} : { descriptor: e.descriptor }),
        ...(e.terminal === undefined ? {} : { terminal: e.terminal }),
        amount: lkr(amount),
        smsDelay: missed ? null : rnd.int(15, 240),
        posts: { date: addDays(date, lag), ...(lag > 0 ? { valueDate: date } : {}) },
        answer: e.answer,
      });
    }
  }
}

function monthly(t: Timeline, m: (typeof MONTHS)[number], i: number, c: StoryCalendar): void {
  const d = (day: number): string => c.d(`${m.start.slice(0, 8)}${String(day).padStart(2, '0')}`);
  sampathServiceCharge(t, d(2), c.d(m.prev[0]), c.d(m.prev[1]));
  sampathSmsAlertFee(t, d(3), c.yyyymm(m.prev[0]));
  purchase(t, {
    bank: 'combank',
    at: at(d(4), '06:05:00'),
    name: 'SAMPLEMUSIC.COM',
    descriptor: 'SAMPLEMUSIC.COM 8881234567 US',
    statementDescription: 'PURCHASE   SAMPLEMUSIC.COM',
    amount: '5.99',
    currency: 'USD',
    posted: ['2,073.74', '2,079.73', '2,071.35'][i] ?? '2,075.00',
    smsDelay: 50,
    posts: { date: d(6), valueDate: d(4) },
    answer: cat('Subscriptions'),
  });
  purchase(t, {
    bank: 'combank',
    at: at(d(10), '21:10:00'),
    name: 'SAMPLE POWER COMPANY',
    amount: ['6,412.80', '7,105.20', '6,880.45'][i] ?? '6,500.00',
    smsDelay: null,
    posts: { date: d(11), valueDate: d(10) },
    answer: cat('Utilities'),
    note: 'online bill payment, no SMS',
  });
  purchase(t, {
    bank: 'sampath',
    at: at(d(12), '07:30:15'),
    name: 'SAMPLE WATER BOARD',
    channel: 'ecom',
    ref: '30000001',
    amount: ['1,150.00', '1,236.50', '1,098.75'][i] ?? '1,150.00',
    smsDelay: 22,
    answer: cat('Utilities'),
  });
  otp(t, { at: at(d(15), '20:00:00'), merchant: 'SAMPLE TELCO PLC', amount: '4,000.00' });
  purchase(t, {
    bank: 'combank',
    at: at(d(15), '20:00:00'),
    name: 'SAMPLE TELCO PLC',
    descriptor: 'SAMPLE TELCO PLC COLOMBO 02 LK',
    amount: '4,000.00',
    smsDelay: null,
    posts: { date: d(16), valueDate: d(15) },
    answer: { type: 'split', category: 'Phone & internet', people: [...SHARED], equal: true },
    sharedWith: [...SHARED],
    note: 'shared bill',
  });
  purchase(t, {
    bank: 'combank',
    at: at(d(16), '06:12:00'),
    name: 'EXAMPLEHOST.COM',
    descriptor: 'EXAMPLEHOST.COM* AB12CD +100****0000 US',
    statementDescription: 'PURCHASE   EXAMPLEHOST.COM* AB12CD',
    amount: '3.50',
    currency: 'USD',
    posted: ['1,210.65', '1,216.60', '1,213.45'][i] ?? '1,211.00',
    smsDelay: 40,
    posts: { date: d(18), valueDate: d(16) },
    answer: cat('Subscriptions'),
  });
  moneyIn(t, {
    bank: 'combank',
    date: d(20),
    description: 'KAMAL SILVA',
    counterparty: 'KAMAL SILVA',
    amount: '1,000.00',
    answer: { type: 'person', person: 'Kamal Silva', meaning: 'repaid_me' },
    sms: { time: '19:42:00', delay: 25 },
  });
  moneyIn(t, {
    bank: 'combank',
    date: d(25),
    description: EMPLOYER,
    counterparty: EMPLOYER,
    amount: '265,000.00',
    answer: { type: 'income', source: 'Salary' },
    sms: { time: '09:01:00', delay: 35 },
  });
  ownTransferToSampath(t, {
    date: d(26),
    arrives: d(27),
    amount: '80,000.00',
    note: `OWN TFR ${c.monthTag(m.start)}`,
  });
  moneyOut(t, {
    bank: 'sampath',
    date: d(28),
    description: 'CEFT/SAMPLE CAPITAL MMF/UNITS',
    counterparty: 'SAMPLE CAPITAL MMF/UNITS',
    amount: '50,000.00',
    answer: { type: 'investment', place: 'SAMPLE CAPITAL MMF' },
    sms: { time: '10:15:40', delay: 15, note: 'SAMPLE CAPITAL MMF' },
  });
  combankInterestAndTax(t, c.d(m.end), ['188.42', '1,904.77', '2,310.06'][i] ?? '100.00');
  sampathInterest(t, {
    date: c.d(m.end),
    from: c.d(m.start),
    to: c.d(m.end),
    amount: ['21.30', '18.95', '17.40'][i] ?? '10.00',
  });
}

/** Sampath's annual card fee and quarterly charge (their descriptions print the year / month). */
function sampathYearlyAndQuarterlyFees(t: Timeline, c: StoryCalendar): void {
  feeRow(t, {
    bank: 'sampath',
    date: c.d('2026-09-15'),
    description: `FEE:VISHWA_ANNUAL_FEE_${c.d('2026-09-15').slice(0, 4)}_100000000001`,
    amount: '500.00',
  });
  feeRow(t, {
    bank: 'sampath',
    date: c.d('2026-10-01'),
    description: `SET_QUA_CHRG_${c.yyyymm('2026-09-01')}_1`,
    amount: '100.00',
  });
}

function oneOffs(t: Timeline, c: StoryCalendar): void {
  sampathYearlyAndQuarterlyFees(t, c);
  moneyOut(t, {
    bank: 'combank',
    date: c.d('2026-09-07'),
    description: 'NIMAL FERNANDO',
    counterparty: 'NIMAL FERNANDO',
    amount: '10,000.00',
    answer: { type: 'person', person: 'Nimal Fernando', meaning: 'i_lent' },
  });
  atm(t, {
    bank: 'combank',
    at: c.at('2026-09-09', '18:22:00'),
    location: 'OTHERBANK OLD ROAD R LK',
    statementLocation: 'OTHERBANK OLD ROAD R',
    cash: '10,000.00',
    fee: '30.00',
    postsOn: c.d('2026-09-10'),
  });
  moneyIn(t, {
    bank: 'combank',
    date: c.d('2026-10-03'),
    description: 'SAMPLE AUTO TRADERS',
    counterparty: 'SAMPLE AUTO TRADERS',
    amount: '1,850,000.00',
    answer: { type: 'asset_sale' },
  });
  moneyOut(t, {
    bank: 'combank',
    date: c.d('2026-10-06'),
    description: 'FD PLACEMENT 7000000123',
    counterparty: 'FD PLACEMENT 7000000123',
    amount: '1,000,000.00',
    answer: { type: 'investment', place: 'ComBank fixed deposit' },
  });
  purchase(t, {
    bank: 'combank',
    at: c.at('2026-10-10', '11:20:00'),
    name: 'SAMPLE HARDWARE',
    descriptor: 'SAMPLE HARDWARE MAHARAGAMA LK',
    amount: '48,750.00',
    smsDelay: 70,
    posts: { date: c.d('2026-10-12'), valueDate: c.d('2026-10-10') },
    answer: cat('Household'),
    project: RENOVATION,
  });
  atm(t, {
    bank: 'sampath',
    at: c.at('2026-10-12', '17:40:21'),
    location: 'SAMPLE BANK ATM MAHARAGAMA',
    statementLocation: 'SAMPLE BANK ATM MAHARAGAMA',
    cash: '5,000.00',
    fee: '30.00',
    postsOn: c.d('2026-10-12'),
  });
  moneyIn(t, {
    bank: 'sampath',
    date: c.d('2026-10-15'),
    description: 'CEFT/NIMAL FERNANDO/LOAN',
    counterparty: 'NIMAL FERNANDO/LOAN',
    amount: '5,000.00',
    answer: { type: 'person', person: 'Nimal Fernando', meaning: 'repaid_me' },
  });
  purchase(t, {
    bank: 'combank',
    at: c.at('2026-10-18', '15:05:00'),
    name: 'SAMPLE TILES CENTRE',
    descriptor: 'SAMPLE TILES CENTRE BORALESGAMUWA LK',
    amount: '86,400.00',
    smsDelay: 55,
    posts: { date: c.d('2026-10-19'), valueDate: c.d('2026-10-18') },
    answer: cat('Household'),
    project: RENOVATION,
  });
  moneyIn(t, {
    bank: 'combank',
    date: c.d('2026-10-21'),
    description: 'AMA PERERA',
    counterparty: 'AMA PERERA',
    amount: '2,000.00',
    answer: { type: 'person', person: 'Ama Perera', meaning: 'repaid_me' },
    sms: { time: '18:05:00', delay: 40 },
  });
  atm(t, {
    bank: 'combank',
    at: c.at('2026-11-02', '16:44:00'),
    location: 'CITY OFFICE-1 BR COLOMBO COLK',
    statementLocation: 'CITY OFFICE-1 BR COLOMBO',
    cash: '5,000.00',
    fee: '0.00',
    postsOn: c.d('2026-11-02'),
    receiptUrl: 'https://vas.combank.net/rec/XXXXXXXXXXXXXXXX',
  });
  purchase(t, {
    bank: 'combank',
    at: c.at('2026-11-07', '10:40:00'),
    name: 'SAMPLE PAINTS',
    descriptor: 'SAMPLE PAINTS KOTTAWA LK',
    amount: '23,560.50',
    smsDelay: 45,
    posts: { date: c.d('2026-11-08'), valueDate: c.d('2026-11-07') },
    answer: cat('Household'),
    project: RENOVATION,
  });
  purchase(t, {
    bank: 'combank',
    at: c.at('2026-11-14', '09:55:00'),
    name: 'SAMPLE HARDWARE',
    descriptor: 'SAMPLE HARDWARE MAHARAGAMA LK',
    amount: '12,300.00',
    smsDelay: 65,
    posts: { date: c.d('2026-11-16'), valueDate: c.d('2026-11-14') },
    answer: cat('Household'),
    project: RENOVATION,
  });
  moneyIn(t, {
    bank: 'sampath',
    date: c.d('2026-11-15'),
    description: 'CEFT/NIMAL FERNANDO/LOAN',
    counterparty: 'NIMAL FERNANDO/LOAN',
    amount: '5,000.00',
    answer: { type: 'person', person: 'Nimal Fernando', meaning: 'repaid_me' },
  });
  moneyOut(t, {
    bank: 'combank',
    date: c.d('2026-11-21'),
    description: 'R SILVA MASON',
    counterparty: 'R SILVA MASON',
    amount: '35,000.00',
    answer: { type: 'category_transfer', category: 'Household' },
  });
  atm(t, {
    bank: 'sampath',
    at: c.at('2026-11-23', '11:02:37'),
    location: 'SAMPLE BANK ATM MAHARAGAMA',
    statementLocation: 'SAMPLE BANK ATM MAHARAGAMA',
    cash: '10,000.00',
    fee: '30.00',
    postsOn: c.d('2026-11-23'),
  });
}

/** The demo story on a calendar (default: its fixed dates, 1 Sep - 30 Nov 2026). */
export function demoStory(c: StoryCalendar = FIXED_CALENDAR): Timeline {
  const t = new Timeline('demo', { combank: minor('185,400.00'), sampath: minor('42,800.00') });
  for (const [i, m] of MONTHS.entries()) monthly(t, m, i, c);
  oneOffs(t, c);
  everyday(t, new Random(20_260_901), c);
  return t;
}
