/**
 * GET /v1/questions carries an unsure bank message as a single question in the shape installed
 * iPhone builds decode and answer (D-132): kind `sms_unsure`, opaque `sms_out` / `sms_in` /
 * `sms_dismiss` actions they post back by option id, none rulable, no "Something else", not urgent,
 * no transaction. Frozen here until the fixture file lands with its Swift case. Synthetic data only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  PURCHASE_AGAIN_RECEIVED,
  PURCHASE_ANSWER,
  PURCHASE_AS_CREDIT,
  PURCHASE_RECEIVED,
  PURCHASE_SMS,
  PURCHASE_SMS_AGAIN,
  PURCHASE_SMS_UNKNOWN_CARD,
} from '@nett/core/formats/fixtures/sms.ts';
import { deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { deps } from '../../../server/test/db/formats/learn-kit.ts';
import {
  boundUser,
  learnSms,
  originalOf,
  scriptedSms,
  SMS_NOW,
  sms,
} from '../../../server/test/db/formats/sms-kit.ts';
import { appApi, tickingClock } from './kit.ts';

/** The fields of every single question the app decodes, in the order the API sends them. */
const CARD_FIELDS = [
  'id',
  'kind',
  'prompt',
  'detail',
  'options',
  'bestOptionId',
  'amount',
  'urgent',
  'transaction',
  'createdAt',
];

/** The one sms_unsure single in a GET /v1/questions body, as sent. */
function unsureCard(body: unknown): Record<string, unknown> {
  const singles: unknown =
    typeof body === 'object' && body !== null && 'singles' in body ? body.singles : null;
  if (!Array.isArray(singles)) throw new TypeError('no singles in the queue');
  const list: unknown[] = singles;
  const card = list.find(
    (q): q is Record<string, unknown> =>
      typeof q === 'object' && q !== null && 'kind' in q && q.kind === 'sms_unsure',
  );
  if (card === undefined) throw new Error('no sms_unsure single');
  return card;
}

describe('the review queue (GET /v1/questions): an unsure bank message', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  it('is a single question in the shape installed builds show and answer', async () => {
    const { user, bank } = await boundUser('api-sms-unsure', users);
    const model = scriptedSms(PURCHASE_ANSWER);
    await learnSms(user, originalOf(await sms(user, PURCHASE_SMS, PURCHASE_RECEIVED)), {
      ports: model.ports,
      deps: deps(model.steps),
    });
    await sms(user, PURCHASE_SMS_AGAIN.replace('16/11/26', '39/19/26'), PURCHASE_AGAIN_RECEIVED);
    const api = await appApi({ now: tickingClock(SMS_NOW) });
    const reply = await api.call(user, 'GET', '/v1/questions');
    const card = unsureCard(reply.body);
    expect(Object.keys(card)).toStrictEqual(CARD_FIELDS);
    expect({ ...card, id: 'ID', createdAt: 'AT' }).toStrictEqual({
      id: 'ID',
      kind: 'sms_unsure',
      prompt: 'A bank text said Rs 640.00 on Sample savings. What was it?',
      detail: 'From SAMPLEBNK on 16 Nov. Nett couldn’t read all of it.',
      options: [
        {
          id: 'o1',
          label: 'Rs 640.00 out of Sample savings',
          action: { type: 'sms_out', accountId: bank },
          rulable: false,
        },
        {
          id: 'i1',
          label: 'Rs 640.00 into Sample savings',
          action: { type: 'sms_in', accountId: bank },
          rulable: false,
        },
        { id: 'n', label: 'Not a payment', action: { type: 'sms_dismiss' }, rulable: false },
      ],
      bestOptionId: 'o1',
      amount: { minor: 64_000, currency: 'LKR', formatted: 'Rs 640.00' },
      urgent: false,
      transaction: null,
      createdAt: 'AT',
    });
  });

  it('marks no best guess as an id no option has, never null, in the same shape installed builds decode', async () => {
    const { user, bank } = await boundUser('api-sms-unsure-none', users);
    const stored = originalOf(await sms(user, PURCHASE_SMS_UNKNOWN_CARD, PURCHASE_RECEIVED));
    const model = scriptedSms(PURCHASE_AS_CREDIT);
    await learnSms(user, stored, { ports: model.ports, deps: deps(model.steps) });
    const api = await appApi({ now: tickingClock(SMS_NOW) });
    const reply = await api.call(user, 'GET', '/v1/questions');
    const card = unsureCard(reply.body);
    expect(Object.keys(card)).toStrictEqual(CARD_FIELDS);
    expect([card.bestOptionId, card.options]).toStrictEqual([
      '',
      [
        {
          id: 'o1',
          label: 'Rs 1,250.00 out of Sample savings',
          action: { type: 'sms_out', accountId: bank },
          rulable: false,
        },
        {
          id: 'i1',
          label: 'Rs 1,250.00 into Sample savings',
          action: { type: 'sms_in', accountId: bank },
          rulable: false,
        },
        { id: 'n', label: 'Not a payment', action: { type: 'sms_dismiss' }, rulable: false },
      ],
    ]);
  });
});
