/**
 * Replaying the generated scenarios (packages/core/test/fixtures/scenarios, see its README) on a
 * fresh ledger with the real bank plug-ins: the ledger setup every expected.json assumes.
 * Files are read with the generator's own validating loader.
 */
import { loadBytes, loadExpected, loadSms } from '../../../../../scripts/lib/scenarios/load.ts';
import { PERSON_ALIASES } from '../../../../../scripts/lib/scenarios/model.ts';
import type { ExpectedJson, RowRef, SmsRef } from '../../../../../scripts/lib/scenarios/model.ts';
import type { ImportResult, IngestSmsResult } from '../../../src/contracts.ts';
import { ingestSms } from '../../../src/ingest.ts';
import { importStatement } from '../../../src/imports.ts';
import { asUser, createTestUser } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { createBank, createPlace } from './helpers.ts';

export type { ExpectedJson, RowRef, SmsRef } from '../../../../../scripts/lib/scenarios/model.ts';
export { loadExpected } from '../../../../../scripts/lib/scenarios/load.ts';
export type ExpectedQuestion = NonNullable<ExpectedJson['questions']>[number];

export interface Ledger {
  user: TestUser;
  combank: string;
  sampath: string;
  people: Record<string, string>;
}

export interface Replayed {
  /** Ingest result per `scenario#index` of sms.json. */
  sms: Map<string, IngestSmsResult>;
  /** Import result per `scenario/file`; the last import of a file wins. */
  imports: Map<string, ImportResult>;
}

/** ComBank + Sampath with their aliases and the three people with their payee aliases, as the scenarios README assumes. */
export async function scenarioLedger(label: string): Promise<Ledger> {
  const user = await createTestUser(label);
  const [combank, sampath, ama, kamal, nimal] = await Promise.all([
    createBank(user, {
      name: 'ComBank savings',
      bankCode: 'combank',
      aliases: [
        { kind: 'account_number', value: '8000000001' },
        { kind: 'card_last4', value: '1234' },
      ],
    }),
    createBank(user, {
      name: 'Sampath savings',
      bankCode: 'sampath',
      aliases: [
        { kind: 'account_number', value: '100000000001' },
        { kind: 'account_suffix', value: '0001' },
      ],
    }),
    createPlace(user, 'person', 'Ama Perera', [
      { kind: 'payee_pattern', value: PERSON_ALIASES['Ama Perera'] },
    ]),
    createPlace(user, 'person', 'Kamal Silva', [
      { kind: 'payee_pattern', value: PERSON_ALIASES['Kamal Silva'] },
    ]),
    createPlace(user, 'person', 'Nimal Fernando', [
      { kind: 'payee_pattern', value: PERSON_ALIASES['Nimal Fernando'] },
    ]),
  ]);
  return {
    user,
    combank,
    sampath,
    people: { 'Ama Perera': ama, 'Kamal Silva': kamal, 'Nimal Fernando': nimal },
  };
}

/** Statements are imported after their period, like a user downloading them. */
const IMPORT_NOW = new Date('2027-02-01T10:00:00+05:30');

async function replaySms(ledger: Ledger, scenario: string, into: Replayed): Promise<void> {
  const messages = await loadSms(scenario);
  for (const [index, m] of messages.entries()) {
    // oxlint-disable-next-line no-await-in-loop -- SMS arrive one after another
    const result = await asUser(
      ledger.user,
      async (ctx) =>
        ingestSms(ctx, { text: m.text, sender: m.sender, receivedAt: m.received_at, via: 'test' }),
      { now: new Date(m.received_at) },
    );
    into.sms.set(`${scenario}#${index}`, result);
  }
}

async function replayStatement(
  ledger: Ledger,
  scenario: string,
  file: string,
  into: Replayed,
): Promise<void> {
  const bytes = await loadBytes(scenario, file);
  const fileName = file.split('/').at(-1) ?? file;
  const mimeType = fileName.endsWith('.xlsx')
    ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    : 'text/csv';
  const result = await asUser(
    ledger.user,
    async (ctx) => importStatement(ctx, { fileName, bytes, mimeType, via: 'test' }),
    { now: IMPORT_NOW },
  );
  into.imports.set(`${scenario}/${fileName}`, result);
}

/** Replays continuesFrom (recursively) then this scenario's steps on the ledger. */
export async function replay(ledger: Ledger, scenario: string, into?: Replayed): Promise<Replayed> {
  const out = into ?? { sms: new Map(), imports: new Map() };
  const exp = await loadExpected(scenario);
  for (const earlier of exp.continuesFrom) {
    // oxlint-disable-next-line no-await-in-loop -- scenarios build on each other in order
    await replay(ledger, earlier, out);
  }
  for (const step of exp.replay) {
    // oxlint-disable-next-line no-await-in-loop -- steps apply in order
    await ('sms' in step
      ? replaySms(ledger, scenario, out)
      : replayStatement(ledger, scenario, step.statement, out));
  }
  return out;
}

/** The transaction an SMS produced or joined. */
export function smsTransaction(replayed: Replayed, scenario: string, ref: SmsRef): string | null {
  return replayed.sms.get(`${ref.scenario ?? scenario}#${ref.index}`)?.detail?.transactionId ?? null;
}

/** Every scenario in the chain (continuesFrom first, then this one). */
export async function chain(scenario: string): Promise<string[]> {
  const exp = await loadExpected(scenario);
  const earlier = await Promise.all(exp.continuesFrom.map(async (s) => chain(s)));
  return [...earlier.flat(), scenario];
}

/** The transaction a statement row backs (rows are identified by their printed content). */
export async function rowTransaction(user: TestUser, row: RowRef): Promise<string | null> {
  const description = row.description.trim().replaceAll(/\s+/gu, ' ');
  return asUser(user, async (ctx) => {
    const [found] = await ctx.tx<{ transaction_id: string }[]>`
      select e.transaction_id from nett.statement_rows sr join nett.evidence e on e.statement_row_id = sr.id
      where sr.seq = ${row.seq} and sr.txn_date = ${row.txnDate} and sr.amount_minor = ${row.amountMinor}
        and regexp_replace(sr.description, '\\s+', ' ', 'g') = ${description}`;
    return found?.transaction_id ?? null;
  });
}
