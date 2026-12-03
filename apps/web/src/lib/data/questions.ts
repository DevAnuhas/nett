/** Review queue and the lists the "something else" picker offers. */
import 'server-only';
import { cache } from 'react';
import { accounts, review } from '@nett/server';
import type { QuestionCard, ReviewQueue } from '@nett/server/contracts.ts';
import { load } from './load';
import type { Loaded } from './load';
import { PICKER_KINDS, toPickerData } from './picker';
import type { PickerData } from './types';

export const QUEUE_LIMIT = 50;
/** The most review.listOpenQuestions returns in one read. */
export const QUEUE_MAX = 200;

/** Cached per request: every open question one by one, for a `?q=` link to one question. */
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

/**
 * Cached per request: the grouped queue (contracts §A) for Home's card, the Questions page and the
 * nav badges. Merchants first (one answer files each), then every other question.
 */
export const loadGroupedQueue = cache(async (limit: number = QUEUE_LIMIT): Promise<Loaded<ReviewQueue>> =>
  load({
    name: 'questions.groups',
    real: async (ctx) => review.getReviewQueue(ctx, { limit }),
    fixture: async (scenario) => {
      const f = await import('@/dev/fixtures');
      return scenario === 'empty' ? f.reviewQueueEmpty : f.reviewQueue;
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
