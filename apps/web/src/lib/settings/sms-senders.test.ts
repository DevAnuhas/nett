import { describe, expect, it } from 'vitest';
import { NettError } from '@nett/server/errors.ts';
import { senderRefusal, smsSendersView, withSender, withoutSender } from './sms-senders.ts';

const SAVINGS = '00000000-0000-4000-8000-000000000001';
const CARD = '00000000-0000-4000-8000-000000000002';
const OLD = '00000000-0000-4000-8000-000000000003';
const GONE = '00000000-0000-4000-8000-000000000004';

const PLACES = [
  { id: SAVINGS, name: 'Sample savings', archived: false },
  { id: CARD, name: 'Sample card', archived: false },
  { id: OLD, name: 'Old sample account', archived: true },
];
const CHOICES = [
  { id: CARD, name: 'Sample card' },
  { id: SAVINGS, name: 'Sample savings' },
];

describe('smsSendersView (Settings: the senders a person bound, D-132)', () => {
  it('names each bound sender’s account and keeps the choices as the server gave them', () => {
    const view = smsSendersView(
      [
        { sender: '+94770000001', accountId: CARD },
        { sender: 'SAMPLEBNK', accountId: SAVINGS },
      ],
      PLACES,
      CHOICES,
    );
    expect(view).toStrictEqual({
      senders: [
        { sender: '+94770000001', accountId: CARD, accountName: 'Sample card', archived: false },
        { sender: 'SAMPLEBNK', accountId: SAVINGS, accountName: 'Sample savings', archived: false },
      ],
      accounts: CHOICES,
    });
  });

  it('says when a sender’s account is archived, so the person can see why it is not read', () => {
    const view = smsSendersView([{ sender: 'OLDBNK', accountId: OLD }], PLACES, CHOICES);
    expect(view.senders).toStrictEqual([
      { sender: 'OLDBNK', accountId: OLD, accountName: 'Old sample account', archived: true },
    ]);
  });

  it('leaves out a sender whose account is gone: deleting the account deleted it too', () => {
    const view = smsSendersView([{ sender: 'GONEBNK', accountId: GONE }], PLACES, CHOICES);
    expect(view.senders).toStrictEqual([]);
  });
});

describe('withSender / withoutSender (the list as the person changes it)', () => {
  const savings = { sender: 'SAMPLEBNK', accountId: SAVINGS, accountName: 'Sample savings', archived: false };
  const card = { sender: '+94770000001', accountId: CARD, accountName: 'Sample card', archived: false };

  const other = { sender: 'OTHERBNK', accountId: SAVINGS, accountName: 'Sample savings', archived: false };

  it('never re-sorts the server’s list: an added sender goes last until the refreshed list replaces it', () => {
    // The server sorts in the database's collation; code-unit order here could disagree with it.
    expect(withSender([savings, card], other)).toStrictEqual([savings, card, other]);
    expect(withSender([savings], card)).toStrictEqual([savings, card]);
    expect(withSender([], savings)).toStrictEqual([savings]);
  });

  it('replaces a sender that is already listed in its place, instead of listing it twice', () => {
    const moved = { ...savings, accountId: CARD, accountName: 'Sample card' };
    expect(withSender([savings, card], moved)).toStrictEqual([moved, card]);
    expect(withSender([card, savings], moved)).toStrictEqual([card, moved]);
  });

  it('removes a sender, and leaves the list alone for one it does not hold', () => {
    expect(withoutSender([card, savings], 'SAMPLEBNK')).toStrictEqual([card]);
    expect(withoutSender([card], 'OTHERBNK')).toStrictEqual([card]);
  });
});

describe('senderRefusal', () => {
  it('shows the server’s own words for a sender or account it refuses, and when one is taken', () => {
    expect([
      senderRefusal(new NettError('invalid_input', 'Nett already knows this sender’s bank.')),
      senderRefusal(new NettError('conflict', 'This sender is already set up for another account.')),
    ]).toStrictEqual([
      { title: 'Sender not added', message: 'Nett already knows this sender’s bank.' },
      { title: 'Sender not added', message: 'This sender is already set up for another account.' },
    ]);
  });

  it('leaves every other refusal to the default copy', () => {
    expect([
      senderRefusal(new NettError('not_found', 'place not found')),
      senderRefusal(new NettError('permission_denied', 'no')),
    ]).toStrictEqual([undefined, undefined]);
  });
});
