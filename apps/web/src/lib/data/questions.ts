/** Review queue and the lists the "something else" picker offers. */
import 'server-only';
import { cache } from 'react';
import { accounts, review } from '@nett/server';
import type { QuestionCard } from '@nett/server/contracts.ts';
import { load } from './load';
import type { Loaded } from './load';
import { PICKER_KINDS, toPickerData } from './picker';
import type { PickerData } from './types';

export const QUEUE_LIMIT = 50;
/** The most review.listOpenQuestions returns in one read. */
export const QUEUE_MAX = 200;

/** Cached per request: Home, the page and both nav badges share one read. */
export const loadReviewQueue = cache(async (limit: number = QUEUE_LIMIT): Promise<Loaded<QuestionCard[]>> =>
  load({
    name: 'questions.queue',
    real: async (ctx) => review.listOpenQuestions(ctx, { limit }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? [] : f.questions.slice(0, limit);
    },
  }),
);

export async function loadPickerData(): Promise<Loaded<PickerData>> {
  return load({
    name: 'questions.picker',
    real: async (ctx) => toPickerData(await accounts.listAccounts(ctx, { kinds: PICKER_KINDS })),
    fixture: async () => {
      const f = await import('@/dev/fixtures');
      return f.pickerData;
    },
  });
}
