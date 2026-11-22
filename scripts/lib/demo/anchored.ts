/**
 * The demo scenario ending on a given day, built in memory by the scenario generator (no files),
 * so the demo always looks current: used by `bun run seed:demo` and by the nightly reset in the
 * web app's hourly tick. Pure: no file system, no clock.
 */
import { generateAnchoredDemo } from '../scenarios/build.ts';
import { EMPLOYER, TIME_ZONE } from '../scenarios/model.ts';

import type { DemoScenario } from '../../../packages/server/src/platform/demo.ts';
import { scenarioAnswers } from './answers.ts';

/** The demo story's time zone: it decides which day is "yesterday" for the anchored scenario. */
export { TIME_ZONE as DEMO_TIME_ZONE } from '../scenarios/model.ts';

const MIME: Record<string, string> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** demo-3-months moved so that its last day is `lastDay` (YYYY-MM-DD in the owner's time zone). */
export function anchoredDemoScenario(lastDay: string): DemoScenario {
  const demo = generateAnchoredDemo(lastDay);
  const { sliced, expected } = demo;
  const paydays = sliced.story.rows
    .filter((r) => r.description === EMPLOYER && r.amount > 0)
    .map((r) => r.txnDate)
    .toSorted();
  return {
    sms: sliced.sms.map((m) => ({ sender: m.sender, text: m.text, receivedAt: m.receivedAt })),
    statements: sliced.statements.map((st) => ({
      fileName: st.slice.file,
      mimeType: MIME[st.slice.file.split('.').at(-1) ?? ''] ?? 'text/plain',
      bytes: st.bytes,
    })),
    answers: scenarioAnswers(expected),
    story: {
      firstDay: demo.firstDay,
      lastDay: demo.lastDay,
      offsetDays: demo.offsetDays,
      timeZone: TIME_ZONE,
      lastPayday: paydays.at(-1) ?? null,
    },
  };
}
