/**
 * The estimate vectors about time (onboarding-estimate-vectors.ts holds the rest, docs/onboarding.md
 * §3): today is the calendar date in the zone given, which zones are known (D-196), cycles and days
 * left across a daylight-saving change, and a zone that changes the year. Hand-worked, as the rest.
 */
import {
  COLOMBO,
  usual,
  USUAL_LEFTOVER,
  figures,
  ON_PAYDAY_25_APRIL,
  DAY_BEFORE_PAYDAY_25_APRIL,
} from './onboarding-estimate-vector-kit.ts';
import type { EstimateVector } from './onboarding-estimate-vector-kit.ts';

export const ZONE_VECTORS: readonly EstimateVector[] = [
  // Today is the calendar date in the time zone given.
  {
    why: 'midnight in Colombo: Colombo’s date counts, though in UTC it is still the day before',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: COLOMBO,
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'a millisecond before midnight in Colombo is still the day before payday',
    picture: usual(25),
    today: '2027-04-24T18:29:59.999Z',
    timeZone: COLOMBO,
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'the same moment read in UTC is the day before payday',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: 'UTC',
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'a zone behind UTC: still the evening before payday in New York',
    picture: usual(25),
    today: '2027-04-25T03:00:00.000Z',
    timeZone: 'America/New_York',
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'a zone far ahead of UTC: already payday in Kiritimati',
    picture: usual(25),
    today: '2027-04-24T10:00:00.000Z',
    timeZone: 'Pacific/Kiritimati',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'a time zone the device does not know reads as Colombo',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: 'Mars/Olympus',
    expected: ON_PAYDAY_25_APRIL,
  },
  // Only UTC, GMT or an IANA Area/Location name, written exactly as the zone database writes it, is
  // known (D-196). JavaScript also reads offsets and any letter case; Swift reads GMT+5 and ICU's
  // abbreviations. Each platform refuses those itself, so all read Colombo.
  {
    why: 'a zone name in the wrong letter case reads as Colombo, not New York',
    picture: usual(25),
    today: '2027-04-25T03:00:00.000Z', // payday in Colombo, still the 24th in New York
    timeZone: 'america/new_york',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'utc in lower case reads as Colombo, not UTC',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: 'utc',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'an offset behind UTC is not a zone name: it reads as Colombo',
    picture: usual(25),
    today: '2027-04-25T03:00:00.000Z',
    timeZone: '-04:00',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'an offset ahead of UTC is not a zone name: it reads as Colombo',
    picture: usual(25),
    today: '2027-04-24T10:00:00.000Z', // already the 25th at +14:00, still the 24th in Colombo
    timeZone: '+14:00',
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'a fixed offset written as a name, GMT+5, reads as Colombo, not five hours ahead of UTC',
    picture: usual(25),
    today: '2027-04-24T18:45:00.000Z', // 00:15 on the 25th in Colombo, 23:45 on the 24th at +05:00
    timeZone: 'GMT+5',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'an abbreviation, PST, reads as Colombo, not Los Angeles',
    picture: usual(25),
    today: '2027-04-25T03:00:00.000Z', // payday in Colombo, still 20:00 on the 24th in Los Angeles
    timeZone: 'PST',
    expected: ON_PAYDAY_25_APRIL,
  },
  {
    why: 'a one-word legacy name, Japan, reads as Colombo, not Tokyo',
    picture: usual(25),
    today: '2027-04-24T16:00:00.000Z', // 01:00 on the 25th in Tokyo, 21:30 on the 24th in Colombo
    timeZone: 'Japan',
    expected: DAY_BEFORE_PAYDAY_25_APRIL,
  },
  {
    why: 'no zone at all reads as Colombo',
    picture: usual(25),
    today: '2027-04-24T18:30:00.000Z',
    timeZone: '',
    expected: ON_PAYDAY_25_APRIL,
  },
  // Days are calendar days in the zone, never 86,400-second intervals: a cycle across a daylight-saving
  // change is an hour short or long, and dividing its seconds would lose or gain a day.
  {
    why: 'a cycle across the spring daylight-saving change in New York is still 31 days',
    picture: usual(1),
    today: '2027-03-20T16:00:00.000Z', // noon EDT; clocks went forward on 14 Mar
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-03-01',
      nextPayday: '2027-04-01',
      cycleDays: 31,
      daysLeft: 12,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 4_750_000, // 7,750,000 − 250,000 × 12
    }),
  },
  {
    why: 'the days left across the spring daylight-saving change in New York',
    picture: usual(1),
    today: '2027-03-10T17:00:00.000Z', // noon EST, four days before the change
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-03-01',
      nextPayday: '2027-04-01',
      cycleDays: 31,
      daysLeft: 22,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 2_250_000, // 7,750,000 − 250,000 × 22
    }),
  },
  {
    why: 'a cycle across the autumn daylight-saving change in New York is still 30 days',
    picture: usual(1),
    today: '2027-11-20T17:00:00.000Z', // noon EST; clocks went back on 7 Nov
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-11-01',
      nextPayday: '2027-12-01',
      cycleDays: 30,
      daysLeft: 11,
      leftover: USUAL_LEFTOVER,
      daily: 258_300,
      assumedSpent: 4_908_700, // 7,750,000 − 258,300 × 11 (2,841,300)
    }),
  },
  {
    why: 'the days left across the autumn daylight-saving change in New York',
    picture: usual(1),
    today: '2027-11-03T16:00:00.000Z', // noon EDT, four days before clocks go back on 7 Nov
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-11-01',
      nextPayday: '2027-12-01',
      cycleDays: 30,
      daysLeft: 28,
      leftover: USUAL_LEFTOVER,
      daily: 258_300,
      assumedSpent: 517_600, // 7,750,000 − 258,300 × 28 (7,232,400)
    }),
  },
  // The zone can change the year as well as the day.
  {
    why: 'already New Year’s Day, and payday, in Kiritimati while UTC is still on 31 December',
    picture: usual(1),
    today: '2027-12-31T20:00:00.000Z', // 10:00 on 1 Jan 2028 in Kiritimati
    timeZone: 'Pacific/Kiritimati',
    expected: figures({
      lastPayday: '2028-01-01',
      nextPayday: '2028-02-01',
      cycleDays: 31,
      daysLeft: 31,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 0,
    }),
  },
  {
    why: 'the same moment read in UTC is the last day of the year, the day before payday',
    picture: usual(1),
    today: '2027-12-31T20:00:00.000Z',
    timeZone: 'UTC',
    expected: figures({
      lastPayday: '2027-12-01',
      nextPayday: '2028-01-01',
      cycleDays: 31,
      daysLeft: 1,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 7_500_000,
    }),
  },
  {
    why: 'still the old year in New York when UTC has reached New Year’s Day',
    picture: usual(1),
    today: '2028-01-01T03:00:00.000Z', // 22:00 on 31 Dec 2027 in New York
    timeZone: 'America/New_York',
    expected: figures({
      lastPayday: '2027-12-01',
      nextPayday: '2028-01-01',
      cycleDays: 31,
      daysLeft: 1,
      leftover: USUAL_LEFTOVER,
      daily: 250_000,
      assumedSpent: 7_500_000,
    }),
  },
];
