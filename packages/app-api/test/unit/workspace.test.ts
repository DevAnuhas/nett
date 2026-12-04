/**
 * Start over's pure parts (src/workspace.ts): the typed phrase and its rule, held to the web's own
 * (apps/web: lib/settings/start-over.ts, lib/feedback/typed-confirmation.ts); the lines of what it
 * deletes and keeps, with their row counts; and the reset body.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- the web's phrase is in a file in the repo
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { workspace } from '@nett/server';
import { matchesTypedPhrase as webMatchesTypedPhrase } from '../../../../apps/web/src/lib/feedback/typed-confirmation.ts';
import { resetBody } from '../../src/schemas.ts';
import {
  START_OVER_PHRASE,
  isStartOverConfirmation,
  matchesTypedPhrase,
  startOverLines,
} from '../../src/workspace.ts';

/** What people type on a phone, and what they should not get away with. */
const TYPED = [
  'start over',
  'Start over',
  '  Start  Over ',
  'START OVER',
  'start over\n',
  'start\tover',
  'start over',
  'start over',
  'start',
  'start over now',
  'startover',
  'start over.',
  'stärt over',
  '',
  '   ',
];

describe('the typed confirmation', () => {
  it('is the phrase the web asks for', async () => {
    const source = await readFile(
      new URL('../../../../apps/web/src/lib/settings/start-over.ts', import.meta.url),
      'utf8',
    );
    expect(START_OVER_PHRASE).toBe('start over');
    expect(source).toContain(`export const START_OVER_PHRASE = '${START_OVER_PHRASE}';`);
  });

  it('matches exactly when the web’s ConfirmSheet would (case and spacing forgiven)', () => {
    const ours = TYPED.map((typed) => ({ typed, ok: matchesTypedPhrase(typed, START_OVER_PHRASE) }));
    const web = TYPED.map((typed) => ({ typed, ok: webMatchesTypedPhrase(typed, START_OVER_PHRASE) }));
    expect(ours).toStrictEqual(web);
    expect(ours.filter((t) => t.ok).map((t) => t.typed)).toStrictEqual([
      'start over',
      'Start over',
      '  Start  Over ',
      'START OVER',
      'start over\n',
      'start\tover',
      'start over',
      'start over',
    ]);
  });

  it('never matches an empty phrase', () => {
    expect(matchesTypedPhrase('', '')).toBe(false);
    expect(matchesTypedPhrase('   ', ' ')).toBe(false);
  });

  it('confirms only a string that matches, as the web’s isStartOverConfirmation', () => {
    expect(isStartOverConfirmation('Start over ')).toBe(true);
    const others: unknown[] = [null, undefined, 1, true, ['start over'], { typed: 'start over' }];
    expect(others.filter((typed) => isStartOverConfirmation(typed))).toStrictEqual([]);
  });
});

describe('startOverLines', () => {
  const counts = {
    wiped: [
      { table: 'transactions', rows: 10 },
      { table: 'ledger_lines', rows: 21 },
      { table: 'accounts', rows: 3 },
      { table: 'account_aliases', rows: 2 },
      { table: 'some_new_table', rows: 7 },
    ],
    kept: [
      { table: 'devices', rows: 1 },
      { table: 'ingest_rate', rows: 2 },
      { table: 'audit_log', rows: 40 },
      { table: 'profiles', rows: 1 },
    ],
  };

  it('lists every line the web shows, in its order, each with the rows of its tables', () => {
    const wiped = startOverLines(counts, 'wiped');
    expect(wiped.map((l) => l.label)).toStrictEqual(workspace.startOverList('wiped'));
    expect(Object.fromEntries(wiped.map((l) => [l.label, l.rows]))).toMatchObject({
      'Your accounts, categories and people': 5,
      'Every transaction': 31,
      'Questions and rules': 0,
    });
    const kept = startOverLines(counts, 'kept');
    expect(kept.map((l) => l.label)).toStrictEqual(workspace.startOverList('kept'));
    expect(Object.fromEntries(kept.map((l) => [l.label, l.rows]))).toMatchObject({
      'Your sign-in, passkeys and settings': 1,
      'Phones that forward SMS, with their tokens': 3,
      'The activity log': 40,
      'Agent tokens and connected apps': 0,
    });
  });

  it('gives a table no line names to no line (a DB test keeps the list and the schema equal)', () => {
    const total = startOverLines(counts, 'wiped').reduce((sum, l) => sum + l.rows, 0);
    expect(total).toBe(36);
  });
});

describe('resetBody', () => {
  it('takes the first day nett counts and the typed phrase', () => {
    const body = { trackFrom: '2026-12-01', confirmation: 'Start over' };
    expect(resetBody.parse(body)).toStrictEqual(body);
  });

  it('refuses a missing or malformed day, a missing phrase and anything else', () => {
    const refused = [
      {},
      { confirmation: 'start over' },
      { trackFrom: '2026-12-01' },
      { trackFrom: null, confirmation: 'start over' },
      { trackFrom: '2026-12-1', confirmation: 'start over' },
      { trackFrom: '2026-12-01', confirmation: 1 },
      { trackFrom: '2026-12-01', confirmation: 'x'.repeat(101) },
      { trackFrom: '2026-12-01', confirmation: 'start over', keepAccounts: true },
    ];
    expect(refused.filter((body) => resetBody.safeParse(body).success)).toStrictEqual([]);
  });
});
