/**
 * The bundled `demo-3-months` scenario (demo-scenario.gen.json, written by
 * `bun run gen:demo-scenario`), parsed into a DemoScenario for the nightly reset.
 */
import data from './demo-scenario.gen.json' with { type: 'json' };
import type { DemoAnswer, DemoScenario, DemoSms, DemoStatement } from './demo.ts';

function decode(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (ch) => ch.codePointAt(0) ?? 0);
}

export function demoScenario(): DemoScenario {
  const sms: DemoSms[] = data.sms.map((m) => ({ sender: m.sender, text: m.text, receivedAt: m.receivedAt }));
  const statements: DemoStatement[] = data.statements.map((s) => ({
    fileName: s.fileName,
    mimeType: s.mimeType,
    bytes: decode(s.base64),
  }));
  // The JSON is generated from typed ScenarioAnswer values; re-checked by demo-scenario.test.ts.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON modules widen literal unions
  const answers = data.answers as DemoAnswer[];
  return { sms, statements, answers };
}
