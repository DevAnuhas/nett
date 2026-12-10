/**
 * Which stored texts are masked (D-139): only a text a bank's own plug-in, read by its sender id,
 * could not read. Its opening and shape are read on the real text; the stored text keeps no digit
 * but the opening's figure. A reading, a learned wording's, or a bound sender's text is stored as
 * it came. Synthetic texts only.
 */
import { describe, expect, it } from 'vitest';
import { combank } from '@nett/core/parsers/banks/combank/index.ts';
import { SAMPATH_SAMPLES } from '@nett/core/parsers/banks/sampath/fixtures/sms.ts';
import { sampath } from '@nett/core/parsers/banks/sampath/index.ts';
import type { BankParser, ParsedSms } from '@nett/core/types.ts';
import {
  matchesSignature,
  storedSmsText,
  unreadByPlugin,
  unreadRecord,
} from '../../../src/engine/sms-unread.ts';
import type { UnreadText } from '../../../src/engine/sms-unread.ts';

const HELD = `LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:14:01 000000`;
const AT = { receivedAt: '2026-11-26T14:15:00+05:30', timeZone: 'Asia/Colombo' };
const UNREAD: ParsedSms = { type: 'unrecognised' };
const COMBANK_DECLINE =
  'Dear Cardholder, your card was declined due to insufficient funds. The attempted transaction amount was LKR 1,250.00 at SAMPLE 482913 LK on 26/11/26 02:10 PM.';

function route(parser: BankParser, sender: string, parsed: ParsedSms, learned: unknown = null) {
  return { parser, parsed, learned, sender };
}

describe('unreadByPlugin', () => {
  it('reads the opening and the shape of a text Sampath’s parser could not read', () => {
    expect(unreadByPlugin(route(sampath, 'SAMPATHTXN', UNREAD), { text: HELD, ...AT })).toStrictEqual({
      opening: {
        amount: { minor: 50_000, currency: 'LKR' },
        account: { kind: 'account_suffix', value: '0001' },
        direction: 'out',
        occurredAt: '2026-11-26T14:14:01+05:30',
        stamp: '2026-11-26T14:14:01+05:30',
        figure: { start: 0, end: 'LKR 500.00'.length },
      },
      cancel: null,
      shape: 'amount_date',
    });
  });

  it('gives no opening for a plug-in without one, but still marks the text unread', () => {
    expect(
      unreadByPlugin(route(combank, 'COMBANK', UNREAD), { text: 'Auth code 123456.', ...AT }),
    ).toStrictEqual({
      opening: null,
      cancel: null,
      shape: 'unlabelled',
    });
  });

  it.each([
    [
      'a reading',
      route(
        sampath,
        'SAMPATHTXN',
        sampath.parseSms({ text: SAMPATH_SAMPLES.pos, sender: 'SAMPATHTXN', ...AT }),
      ),
    ],
    ['a learned wording’s reading', route(sampath, 'SAMPATHTXN', UNREAD, { id: 'wording' })],
    ['a bound sender’s text', route(sampath, '+94770000000', UNREAD)],
    ['another bank’s sender', route(sampath, 'COMBANK', UNREAD)],
  ])('leaves %s alone', (_name, r) => {
    expect(unreadByPlugin(r, { text: HELD, ...AT })).toBeNull();
  });
});

describe('storedSmsText', () => {
  it('stores a text as it came when nothing was unread', () => {
    expect(storedSmsText(HELD, null)).toBe(HELD);
  });

  it('masks every digit of an unread text but its opening figure', () => {
    const unread = unreadByPlugin(route(sampath, 'SAMPATHTXN', UNREAD), { text: HELD, ...AT });
    expect(storedSmsText(HELD, unread)).toBe(
      'LKR 500.00 debited from AC **#### via POS at SAMPLE CAFE ########\n##/##/#### ##:##:## ######',
    );
  });

  it('masks every digit when the text has no opening', () => {
    expect(storedSmsText('Auth code 123456.', { opening: null, cancel: null, shape: 'unlabelled' })).toBe(
      'Auth code ######.',
    );
  });
});

/** Sampath's unread text, read as ingest reads it; throws when its plug-in read it after all. */
function sampathUnread(text: string): UnreadText {
  const unread = unreadByPlugin(route(sampath, 'SAMPATHTXN', UNREAD), { text, ...AT });
  if (unread === null) {
    throw new Error('expected an unread text');
  }
  return unread;
}

describe('unreadRecord', () => {
  it('keys the retry check on the stamp as printed, even one too far ahead to ask with', () => {
    const unread = sampathUnread(
      `LKR 500.00 debited from AC **0001 via POS at SAMPLE CAFE 40000001\n26/11/2026 14:26:30 000000`,
    );
    expect(unread.opening?.occurredAt).toBeNull();
    expect(unreadRecord(unread)).toStrictEqual({
      masked: 'digits',
      stampedAt: '2026-11-26T14:26:30+05:30',
    });
  });
});

describe('matchesSignature', () => {
  it.each([
    [
      'an alert as the bank sends it',
      'YOUR TRANSACTION AT SAMPLE 482913 ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED.',
      true,
    ],
    ['an alert after ComBank’s greeting', COMBANK_DECLINE, true],
    [
      'an alert quoted after other words',
      'fwd: YOUR TRANSACTION AT SAMPLE ON YOUR CARD ENDING WITH 1234 HAS BEEN CANCELLED. is this yours?',
      false,
    ],
    [
      'a message that only mentions one',
      'haha Your transaction at the pharmacy on your card ending 1234 has been cancelled',
      false,
    ],
  ])('reads %s as the bank’s: %s', (_name, text, expected) => {
    expect(matchesSignature(combank, text)).toBe(expected);
  });
});
