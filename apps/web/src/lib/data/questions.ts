/** Review queue and the lists the "something else" picker offers. */
import 'server-only';
import { cache } from 'react';
import { accounts, merchantLogos, openAiPorts, review } from '@nett/server';
import { AI_POLICY } from '@nett/server/ai/config.ts';
import { checkAiGate } from '@nett/server/ai/gate.ts';
import type { QuestionCard, ReviewQueue } from '@nett/server/contracts.ts';
import { serverEnv } from '@/env';
import { load } from './load';
import type { Loaded } from './load';
import { PICKER_KINDS, toPickerData } from './picker';
import type { PickerData } from './types';

export const QUEUE_LIMIT = 50;
/** The most review.listOpenQuestions returns in one read. */
export const QUEUE_MAX = 200;

export const loadCanExplain = cache(async (): Promise<boolean> => {
  if (!AI_POLICY.liveInferenceAuthorized) return false;
  const result = await load({
    name: 'questions.can_explain',
    real: async (ctx) => {
      const ports = openAiPorts(serverEnv().OPENAI_API_KEY ?? null);
      if (ports === null) return false;
      const gate = await checkAiGate(ctx, ports);
      return gate.enabled;
    },
    fixture: () => false,
  });
  return result.ok && result.data;
});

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
    real: async (ctx) => {
      const queue = await review.getReviewQueue(ctx, { limit });
      const keys = queue.groups.flatMap((group) => group.sample[0]?.merchant ?? []);
      const logos = await merchantLogos.publishedMerchantLogos(ctx, keys);
      const groups = queue.groups.map((group) => {
        const merchant = group.sample[0]?.merchant ?? '';
        const logoId = Object.hasOwn(logos, merchant) ? logos[merchant] : undefined;
        return logoId === undefined ? group : { ...group, logoId };
      });
      return { ...queue, groups };
    },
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
