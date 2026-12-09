/**
 * A one-time code is dropped before ingest touches the database at all, whoever sent it (D-132): no
 * lookup of the person's places or bindings, no delivery id, nothing stored. The context records
 * every query and answers none, so a read before the drop shows. Synthetic codes only (000000).
 */
import { describe, expect, it } from 'vitest';
import { FOOTED_CODES } from '@nett/core/formats/fixtures/sms.ts';
import type { Ctx } from '../../src/db.ts';
import { ingestSms } from '../../src/ingest.ts';

describe('ingestSms and a one-time code', () => {
  it.each(['SAMPLEBNK', 'SAMPATHTXN', '', 'Mum', '+94771234567'])(
    'drops every code with a do-not-share warning from %j before any query',
    async (sender) => {
      const touched: string[] = [];
      const tx = (query: TemplateStringsArray) => {
        touched.push(query.join('?'));
        throw new Error('no query may run before a code is dropped');
      };
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only tx is reachable, and it refuses every use
      const ctx = {
        tx,
        userId: crypto.randomUUID(),
        now: new Date('2026-11-28T08:00:00Z'),
      } as unknown as Ctx;
      const results = await Promise.all(
        FOOTED_CODES.map(async (text) =>
          ingestSms(ctx, {
            text,
            sender,
            receivedAt: '2026-11-28T13:20:00+05:30',
            via: 'test',
            deliveryId: crypto.randomUUID(),
          }),
        ),
      );
      expect([results.map((r) => r.detail?.outcome), touched]).toStrictEqual([
        FOOTED_CODES.map(() => 'otp'),
        [],
      ]);
    },
  );
});
