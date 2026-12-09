import { describe, expect, it } from 'vitest';
import { aiUnavailable, NettError } from '@nett/server/errors.ts';
import { toUiError } from '@/lib/ui-error';
import { LEARN_SMS_OVERRIDES, learnedNote, learnSmsRefusal } from './learn-sms.ts';

/** What a refused learn shows, as the action words it. */
function shown(error: unknown): { code: string; title: string; message: string } {
  const { code, title, message } = toUiError(error, LEARN_SMS_OVERRIDES, learnSmsRefusal);
  return { code, title, message };
}

describe('learnedNote (what asking Nett to learn a message’s wording did)', () => {
  it('says a wording was learned, and that Nett reads messages in it by itself from now on', () => {
    expect(learnedNote({ status: 'learned', outcome: 'estimated', failure: null })).toStrictEqual({
      title: 'Wording learned',
      description: 'Nett reads messages like this one by itself from now on.',
    });
  });

  it('says the message was read when Nett already knew its wording', () => {
    expect(learnedNote({ status: 'read', outcome: 'estimated', failure: null })).toStrictEqual({
      title: 'Message read',
      description: 'Nett already knew this wording.',
    });
  });

  it('says nothing was learned from a message with no payment in it', () => {
    expect(learnedNote({ status: 'refused', outcome: null, failure: 'not_a_transaction' })).toStrictEqual({
      title: 'Nothing learned',
      description: 'Nett found no payment in this message.',
    });
  });

  it('points to Questions when Nett was unsure of the wording and asks about the message instead', () => {
    expect(learnedNote({ status: 'refused', outcome: 'unrouted', failure: 'unsure' })).toStrictEqual({
      title: 'Nothing learned',
      description: 'Nett wasn’t sure how to read this wording. It asks you about this message in Questions.',
    });
  });

  it('says only that Nett was unsure when the message stays unread', () => {
    expect(learnedNote({ status: 'refused', outcome: 'ignored', failure: 'unsure' })).toStrictEqual({
      title: 'Nothing learned',
      description: 'Nett wasn’t sure how to read this wording.',
    });
  });
});

describe('a refused learn, in words for people', () => {
  it('shows the server’s own words when it refuses the message', () => {
    expect([
      shown(new NettError('invalid_input', 'Nett already read this message.')),
      shown(new NettError('invalid_input', 'No bank of yours sends from this sender.')),
      shown(
        new NettError(
          'invalid_input',
          'Nett doesn’t learn from messages about codes, passwords or your security.',
        ),
      ),
    ]).toStrictEqual([
      { code: 'invalid_input', title: 'Wording not learned', message: 'Nett already read this message.' },
      {
        code: 'invalid_input',
        title: 'Wording not learned',
        message: 'No bank of yours sends from this sender.',
      },
      {
        code: 'invalid_input',
        title: 'Wording not learned',
        message: 'Nett doesn’t learn from messages about codes, passwords or your security.',
      },
    ]);
  });

  it('shows the server’s words for the daily learning limit, which says when to try again', () => {
    const limit = new NettError('rate_limited', 'Try again in 3 hours.');
    expect(shown(limit)).toStrictEqual({
      code: 'rate_limited',
      title: 'Wording not learned',
      message: 'Try again in 3 hours.',
    });
  });

  it('says AI couldn’t learn it now, whatever the reason, in words about messages (not answers)', () => {
    const expected = {
      code: 'ai_unavailable',
      title: 'Wording not learned',
      message: 'Nett couldn’t learn this wording now. The message stays as it is. Try again later.',
    };
    expect([
      shown(aiUnavailable('off')),
      shown(aiUnavailable('cap')),
      shown(aiUnavailable('outage')),
      shown(aiUnavailable('timeout')),
    ]).toStrictEqual([expected, expected, expected, expected]);
  });

  it('says a message that is gone is gone, never the server’s internal words', () => {
    expect(shown(new NettError('not_found', 'message not found'))).toStrictEqual({
      code: 'not_found',
      title: 'Wording not learned',
      message: 'This message is no longer there.',
    });
  });

  it('keeps the general words for anything else', () => {
    expect(shown(new Error('boom'))).toStrictEqual({
      code: 'unexpected',
      title: 'Something went wrong',
      message: 'Nett could not finish this. Try again in a moment.',
    });
  });
});
