/** Builds every scenario in memory: stories -> slices -> files + expected.json, verified. */
import { calendarEndingOn } from './calendar.ts';
import type { StoryName } from './definitions.ts';
import { SCENARIOS, demoDefinition } from './definitions.ts';
import { buildExpected } from './expected.ts';
import type { ExpectedJson } from './model.ts';
import { indexReadme, scenarioReadme } from './readme.ts';
import type { SlicedScenario } from './slice.ts';
import { sliceScenario } from './slice.ts';
import { DEMO_STORY_DAYS, demoStory } from './stories/demo.ts';
import { twoBankStory } from './stories/two-bank.ts';
import type { Timeline } from './timeline.ts';
import { verifyScenario, verifyStory } from './verify.ts';

/** Where the generated scenarios live, relative to the repository root. */
export const SCENARIOS_DIR = 'packages/core/test/fixtures/scenarios';

export interface GeneratedFile {
  /** Path relative to SCENARIOS_DIR. */
  path: string;
  content: string | Uint8Array;
}

export interface Generated {
  scenarios: { sliced: SlicedScenario; expected: ExpectedJson }[];
  files: GeneratedFile[];
}

export function generateScenarios(): Generated {
  const stories: Record<StoryName, Timeline> = { 'two-bank': twoBankStory(), demo: demoStory() };
  for (const story of Object.values(stories)) verifyStory(story);
  const sliced = SCENARIOS.map((def) => sliceScenario(def, stories[def.story]));
  for (const sc of sliced) verifyScenario(sc);
  const scenarios = sliced.map((sc) => ({ sliced: sc, expected: buildExpected(sc, sliced) }));
  const files: GeneratedFile[] = [
    { path: 'README.md', content: indexReadme(sliced) },
    ...scenarios.flatMap(({ sliced: sc, expected }) => {
      const dir = sc.def.name;
      return [
        ...sc.statements.map((st) => ({ path: `${dir}/${st.slice.file}`, content: st.bytes })),
        ...(sc.def.sms === null ? [] : [{ path: `${dir}/sms.json`, content: sc.smsJson }]),
        { path: `${dir}/expected.json`, content: `${JSON.stringify(expected, null, 2)}\n` },
        { path: `${dir}/README.md`, content: scenarioReadme(sc, expected) },
      ];
    }),
  ];
  return { scenarios, files };
}

export interface AnchoredDemo {
  sliced: SlicedScenario;
  expected: ExpectedJson;
  /** First and last day of the story on this calendar (owner-local dates). */
  firstDay: string;
  lastDay: string;
  /** Days the fixed story moved. */
  offsetDays: number;
}

/**
 * The demo-3-months scenario shifted so its last day is `lastDay` (YYYY-MM-DD, owner-local),
 * built and verified in memory exactly like the fixtures (every statement parsed back and
 * self-checked). `lastDay` = the fixed last day gives the committed fixtures.
 */
export function generateAnchoredDemo(lastDay: string): AnchoredDemo {
  const calendar = calendarEndingOn(DEMO_STORY_DAYS.last, lastDay);
  const story = demoStory(calendar);
  verifyStory(story);
  const sliced = sliceScenario(demoDefinition(calendar), story);
  verifyScenario(sliced);
  return {
    sliced,
    expected: buildExpected(sliced, [sliced]),
    firstDay: calendar.d(DEMO_STORY_DAYS.first),
    lastDay: calendar.d(DEMO_STORY_DAYS.last),
    offsetDays: calendar.offsetDays,
  };
}

/** The anchored demo as files (paths relative to its own directory), like the fixture directory. */
export function anchoredDemoFiles(demo: AnchoredDemo): GeneratedFile[] {
  const { sliced, expected } = demo;
  return [
    ...sliced.statements.map((st) => ({ path: st.slice.file, content: st.bytes })),
    { path: 'sms.json', content: sliced.smsJson },
    { path: 'expected.json', content: `${JSON.stringify(expected, null, 2)}\n` },
    { path: 'README.md', content: scenarioReadme(sliced, expected) },
  ];
}
