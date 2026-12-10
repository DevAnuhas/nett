/**
 * Reading a RevenueCat webhook body loosely (docs/billing.md §5 step 2): only the event id, type,
 * environment and the app user ids; anything else is ignored, and new fields or types never make a
 * delivery fail. Bodies follow RevenueCat's documented shape (`{ api_version, event: { … } }`).
 */
import { describe, expect, it } from 'vitest';
import { parseWebhookEvent } from '../../../src/billing/webhook-http.ts';

const A = '0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51';
const B = '7d3e2c1b-9a8f-4e6d-8c5b-4a3f2e1d0c9b';

function body(event: Record<string, unknown>): unknown {
  return {
    api_version: '1.0',
    event: { id: 'C1A2B3D4-E5F6-4789-ABCD-0123456789AB', type: 'RENEWAL', ...event },
  };
}

describe('parseWebhookEvent', () => {
  it('reads the id, type, environment and the person the event names', () => {
    expect(
      parseWebhookEvent(
        body({
          environment: 'PRODUCTION',
          app_user_id: A,
          original_app_user_id: A,
          aliases: [A],
          price: 4.99,
          country_code: 'LK',
          transaction_id: '2000000123456789',
          subscriber_attributes: { $email: { value: 'someone@example.test' } },
        }),
      ),
    ).toStrictEqual({
      eventId: 'C1A2B3D4-E5F6-4789-ABCD-0123456789AB',
      type: 'RENEWAL',
      environment: 'production',
      appUserIds: [A],
    });
  });

  it('reads both sides of a TRANSFER (it has no app_user_id)', () => {
    expect(
      parseWebhookEvent(
        body({ type: 'TRANSFER', environment: 'SANDBOX', transferred_from: [A], transferred_to: [B] }),
      ),
    ).toMatchObject({ type: 'TRANSFER', environment: 'sandbox', appUserIds: [A, B] });
  });

  it('keeps both sides of a TRANSFER first, so the cap of 20 never drops one', () => {
    const aliases = Array.from({ length: 30 }, () => crypto.randomUUID());
    const parsed = parseWebhookEvent(
      body({ type: 'TRANSFER', aliases, transferred_from: [A], transferred_to: [B] }),
    );
    expect(parsed?.appUserIds.slice(0, 2)).toStrictEqual([A, B]);
    expect(parsed?.appUserIds).toHaveLength(20);
  });

  it('keeps only lowercase UUIDs, each once, at most 20', () => {
    const many = Array.from({ length: 30 }, () => crypto.randomUUID());
    const parsed = parseWebhookEvent(
      body({
        app_user_id: '$RCAnonymousID:0b6f4f3e5a524b7e9d213f0c1d2e4a51',
        original_app_user_id: A.toUpperCase(),
        aliases: [A, A, 42, null, ...many],
      }),
    );
    expect(parsed?.appUserIds).toStrictEqual([A, ...many.slice(0, 19)]);
  });

  it('reads an unknown environment as unknown, and a type it cannot keep as UNKNOWN', () => {
    expect(parseWebhookEvent(body({ environment: 'STAGING', type: 'brand new type!' }))).toMatchObject({
      environment: 'unknown',
      type: 'UNKNOWN',
    });
    expect(parseWebhookEvent(body({ environment: undefined, type: 42 }))).toMatchObject({
      environment: 'unknown',
      type: 'UNKNOWN',
    });
  });

  it('reads the test event', () => {
    expect(parseWebhookEvent(body({ type: 'TEST', app_user_id: 'test-user' }))).toMatchObject({
      type: 'TEST',
      appUserIds: [],
    });
  });

  it.each([
    ['not an object', 'RENEWAL'],
    ['an array', [1, 2]],
    ['null', null],
    ['no event', { api_version: '1.0' }],
    ['an event that is not an object', { event: 'RENEWAL' }],
    ['an event without an id', { event: { type: 'RENEWAL' } }],
    ['an id that is not a string', { event: { id: 42, type: 'RENEWAL' } }],
    ['an empty id', { event: { id: '', type: 'RENEWAL' } }],
    ['an id with spaces', { event: { id: 'evt one', type: 'RENEWAL' } }],
    ['an id over 128 characters', { event: { id: 'e'.repeat(129), type: 'RENEWAL' } }],
  ])('refuses %s', (_what, value) => {
    expect(parseWebhookEvent(value)).toBeNull();
  });
});
