/** Builds every scenario in memory: stories -> slices -> files + expected.json, verified. */
import type { StoryName } from './definitions.ts';
import { SCENARIOS } from './definitions.ts';
import { buildExpected } from './expected.ts';
import type { ExpectedJson } from './model.ts';
import { indexReadme, scenarioReadme } from './readme.ts';
import type { SlicedScenario } from './slice.ts';
import { sliceScenario } from './slice.ts';
import { demoStory } from './stories/demo.ts';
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
