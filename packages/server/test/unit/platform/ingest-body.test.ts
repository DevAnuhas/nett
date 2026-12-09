/** The ingest endpoint's body (ARCHITECTURE.md §8.2), without a database: the optional delivery id. */
import { describe, expect, it } from 'vitest';
import { INGEST_LIMITS, parseIngestBody, resultAudit } from '../../../src/platform/ingest-http.ts';

const BODY = {
  text: 'Dear Cardholder, Purchase at SAMPLE CAFE COLOMBO 05 LK for LKR 850.00 on 17/11/26 02:34 PM has been authorised on your debit card ending #1234.',
  sender: 'COMBANK',
  received_at: '2026-11-17T14:36:02+05:30',
};
const ID = '0b6f4f3e-5a52-4b7e-9d21-3f0c1d2e4a51';

describe('parseIngestBody', () => {
  it('reads a body without a delivery id, as older app builds and the Shortcut send it', () => {
    expect(parseIngestBody(BODY)).toStrictEqual({
      text: BODY.text,
      sender: 'COMBANK',
      receivedAt: BODY.received_at,
      deliveryId: null,
    });
    expect(parseIngestBody({ ...BODY, delivery_id: null })).toMatchObject({ deliveryId: null });
  });

  it('reads a delivery id beside received_at, lower-cased, as the iPhone app sends it', () => {
    expect(parseIngestBody({ ...BODY, delivery_id: ID })).toMatchObject({ deliveryId: ID });
    // Swift's UUID().uuidString is upper case: the same id.
    expect(parseIngestBody({ ...BODY, delivery_id: ID.toUpperCase() })).toMatchObject({ deliveryId: ID });
  });

  it('refuses a delivery id that is not one UUID string of at most 64 characters', () => {
    const refused: unknown[] = [
      '',
      ' ',
      42,
      true,
      {},
      [ID],
      ID.replaceAll('-', ''),
      `{${ID}}`,
      ` ${ID}`,
      `${ID}0`,
      'not-a-uuid',
      // The nil UUID is no delivery: a client sending it for every message would lose all but one.
      '00000000-0000-0000-0000-000000000000',
      'a'.repeat(INGEST_LIMITS.maxDeliveryIdChars + 1),
    ];
    expect(refused.map((value) => parseIngestBody({ ...BODY, delivery_id: value }))).toStrictEqual(
      refused.map(() => 'delivery_id must be a UUID'),
    );
  });

  it('keeps every other check before the delivery id', () => {
    expect(parseIngestBody({ ...BODY, text: '', delivery_id: 'x' })).toBe('text is required');
  });
});

describe('resultAudit', () => {
  it('records the result and outcome, and flags a delivery id reused for another message, never the id', () => {
    const originalId = crypto.randomUUID();
    expect(resultAudit({ status: 'duplicate' })).toStrictEqual({ result: 'duplicate' });
    expect(resultAudit({ status: 'accepted', detail: { originalId, outcome: 'estimated' } })).toStrictEqual({
      result: 'accepted',
      outcome: 'estimated',
    });
    expect(
      resultAudit({
        status: 'accepted',
        detail: { originalId, outcome: 'estimated', deliveryIdReused: true },
      }),
    ).toStrictEqual({ result: 'accepted', outcome: 'estimated', deliveryIdReused: true });
  });
});
