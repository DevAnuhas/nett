/**
 * Learning a bank message's wording from Settings (D-131, docs/learned-formats.md §8.2): the
 * messages Nett couldn't read from senders the person added, and what asking Nett to learn one's
 * wording did, in words for people. Pure: the action and the list use it.
 */
import type { NettError } from '@nett/server/errors.ts';
import type { LearnSmsResult, UnreadSms } from '@nett/server/formats.ts';
import type { UiErrorExplain, UiErrorOverrides } from '@/lib/ui-error';

export type { LearnSmsResult, UnreadSms } from '@nett/server/formats.ts';

export interface UnreadSmsView {
  /** `formatLearningOn()`: while it is false nothing is read and the list never shows. */
  learningOn: boolean;
  /** Newest first, as the server lists them (`unreadBoundSms`). */
  messages: UnreadSms[];
}

/** Learning is off: nothing to read, nothing to show. */
export const LEARNING_OFF: UnreadSmsView = { learningOn: false, messages: [] };

/** What a learn did, as a toast. */
export interface LearnedNote {
  title: string;
  description: string;
}

const UNSURE = 'Nett wasn’t sure how to read this wording.';

export function learnedNote(result: Pick<LearnSmsResult, 'status' | 'outcome' | 'failure'>): LearnedNote {
  if (result.status === 'learned') {
    return {
      title: 'Wording learned',
      description: 'Nett reads messages like this one by itself from now on.',
    };
  }
  if (result.status === 'read') {
    return { title: 'Message read', description: 'Nett already knew this wording.' };
  }
  if (result.failure === 'not_a_transaction') {
    return { title: 'Nothing learned', description: 'Nett found no payment in this message.' };
  }
  // Unsure: held as a question ('unrouted') when an amount read, else left unread to learn again.
  return {
    title: 'Nothing learned',
    description:
      result.outcome === 'unrouted' ? `${UNSURE} It asks you about this message in Questions.` : UNSURE,
  };
}

const NOT_LEARNED = 'Wording not learned';

/** Copy for the refusals `learnSmsFormat` does not word for people. */
export const LEARN_SMS_OVERRIDES: UiErrorOverrides = {
  // The server's words for these speak of answering a question, which this is not.
  ai_unavailable: {
    title: NOT_LEARNED,
    message: 'Nett couldn’t learn this wording now. The message stays as it is. Try again later.',
  },
  not_found: { title: NOT_LEARNED, message: 'This message is no longer there.' },
};

/**
 * The server's own words: `learnSmsFormat` words its refusals of a message for people (already
 * read, no bank of the person's sends from its sender, a message about codes or security), and the
 * learning rate says when to try again. Anything else keeps the overrides or the default copy.
 */
export const learnSmsRefusal: UiErrorExplain = (error: NettError) =>
  error.code === 'invalid_input' || error.code === 'rate_limited'
    ? { title: NOT_LEARNED, message: error.message }
    : undefined;
