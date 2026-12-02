/**
 * The demo scenario regenerated to end on any day: on its own last day it is the committed
 * fixture, and moved by k days every date in it (SMS, statement rows and periods, dates inside
 * descriptions, answers, paydays) moves by exactly k days while everything else stays identical.
 */
import { assert, integer, property } from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays } from '@nett/core/parsers/shared/dates.ts';
import { detectStatementParser, parseSms } from '@nett/core/parsers/index.ts';
import type { ParsedStatement } from '@nett/core/types.ts';
import type { DemoAnswer, DemoScenario, DemoSms } from '../../../src/platform/demo.ts';
import { anchoredDemoScenario } from '../../../../../scripts/lib/demo/anchored.ts';
import { scenarioAnswers } from '../../../../../scripts/lib/demo/answers.ts';
import { loadBytes, loadExpected, loadSms } from '../../../../../scripts/lib/scenarios/load.ts';
import type { ScenarioSms } from '../../../../../scripts/lib/scenarios/load.ts';

const DEMO = 'demo-3-months';
const FIXED_LAST_PAYDAY = '2026-11-25';

function asFixtureSms(m: DemoSms): ScenarioSms {
  return { sender: m.sender, text: m.text, received_at: m.receivedAt };
}

function shiftAnswers(answers: readonly DemoAnswer[], k: number): DemoAnswer[] {
  const moved: DemoAnswer[] = [];
  for (const a of answers) moved.push({ ...a, date: addDays(a.date, k) });
  return moved;
}

const FIXED_LAST_DAY = '2026-11-30';
const TZ = 'Asia/Colombo';

/** '2026-09-03T08:17:07+05:30' moved by k days (Colombo has no daylight saving). */
function shiftInstant(iso: string, k: number): string {
  return `${addDays(iso.slice(0, 10), k)}${iso.slice(10)}`;
}

function parseStatementFile(fileName: string, bytes: Uint8Array): ParsedStatement {
  const parsed = detectStatementParser(fileName, bytes)?.parseStatement(fileName, bytes);
  if (parsed?.ok !== true) throw new Error(`${fileName} does not parse`);
  return parsed.statement;
}

/** An SMS as the parser reads it, with its dates moved by k days. */
function smsShape(m: DemoSms, k: number): unknown {
  const { parsed } = parseSms({ text: m.text, sender: m.sender, receivedAt: m.receivedAt, timeZone: TZ });
  const occurredAt = 'occurredAt' in parsed ? shiftInstant(parsed.occurredAt, k) : null;
  return {
    sender: m.sender,
    receivedAt: shiftInstant(m.receivedAt, k),
    parsed: { ...parsed, ...(occurredAt === null ? {} : { occurredAt }) },
  };
}

/** A parsed statement with its dates moved by k days and the date tokens of descriptions masked. */
function statementShape(st: ParsedStatement, k: number): unknown {
  return {
    ...st,
    periodStart: addDays(st.periodStart, k),
    periodEnd: addDays(st.periodEnd, k),
    rows: st.rows.map((r) => ({
      ...r,
      txnDate: addDays(r.txnDate, k),
      valueDate: r.valueDate === null ? null : addDays(r.valueDate, k),
      description: r.description
        .replaceAll(/\d/gu, '9')
        .replaceAll(/\b(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/gu, 'MON'),
    })),
  };
}

/** Dates printed inside statement descriptions that fall outside the story (a missed shift). */
function staleDates(scenario: DemoScenario): string[] {
  const from = addDays(scenario.story.firstDay, -62);
  const to = scenario.story.lastDay;
  return scenario.statements.flatMap((st) =>
    parseStatementFile(st.fileName, st.bytes).rows.flatMap((r) =>
      [...r.description.matchAll(/(?<d>\d{2})-(?<m>\d{2})-(?<y>\d{4})/gu)]
        .map((m) => `${m.groups?.y}-${m.groups?.m}-${m.groups?.d}`)
        .filter((date) => date < from || date > to),
    ),
  );
}

describe('anchored demo scenario', () => {
  it('is the committed fixture when it ends on the fixed last day of the story', async () => {
    const scenario = anchoredDemoScenario(FIXED_LAST_DAY);
    const files = await Promise.all(scenario.statements.map(async (st) => loadBytes(DEMO, st.fileName)));
    // Compare plain byte arrays (readFile gives a Buffer, the generator a Uint8Array).
    expect(scenario.statements.map((st) => new Uint8Array(st.bytes))).toStrictEqual(
      files.map((f) => new Uint8Array(f)),
    );
    await expect(loadSms(DEMO)).resolves.toStrictEqual(scenario.sms.map((m) => asFixtureSms(m)));
    expect(scenario.answers).toStrictEqual(scenarioAnswers(await loadExpected(DEMO)));
    expect(scenario.story).toStrictEqual({
      firstDay: '2026-09-01',
      lastDay: FIXED_LAST_DAY,
      offsetDays: 0,
      timeZone: 'Asia/Colombo',
      lastPayday: '2026-11-25',
    });
  });

  it('moves every date by the same number of days and nothing else', () => {
    const fixed = anchoredDemoScenario(FIXED_LAST_DAY);
    const fixedStatements = fixed.statements.map((st) => parseStatementFile(st.fileName, st.bytes));
    assert(
      property(integer({ min: 1, max: 3650 }), (k) => {
        const moved = anchoredDemoScenario(addDays(FIXED_LAST_DAY, k));
        expect(moved.story).toStrictEqual({
          ...fixed.story,
          firstDay: addDays(fixed.story.firstDay, k),
          lastDay: addDays(FIXED_LAST_DAY, k),
          offsetDays: k,
          lastPayday: addDays(FIXED_LAST_PAYDAY, k),
        });
        expect(moved.sms.map((m) => smsShape(m, 0))).toStrictEqual(fixed.sms.map((m) => smsShape(m, k)));
        expect(
          moved.statements.map((st) => statementShape(parseStatementFile(st.fileName, st.bytes), 0)),
        ).toStrictEqual(fixedStatements.map((st) => statementShape(st, k)));
        expect(moved.answers).toStrictEqual(shiftAnswers(fixed.answers, k));
        expect(staleDates(moved)).toStrictEqual([]);
      }),
      { numRuns: 8 },
    );
  });
});
