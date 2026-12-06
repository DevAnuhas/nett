/** Every story the scenarios are sliced from, built fresh (deterministic). */
import type { StoryName } from '../definitions.ts';
import type { Timeline } from '../timeline.ts';
import { demoStory } from './demo.ts';
import { historyStory } from './history.ts';
import { twoBankStory } from './two-bank.ts';

export function allStories(): Record<StoryName, Timeline> {
  return { 'two-bank': twoBankStory(), demo: demoStory(), history: historyStory() };
}
