/**
 * Base64 files through the app (POST /v1/imports, POST /v1/receipts, via 'web'): a held statement,
 * a duplicate, an unreadable file, receipts new and attached, and the size limits (declared and
 * real bodies, the base64 length the MCP schema allows). Synthetic statement files from
 * packages/core/test/fixtures/scenarios.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { loadBytes } from '../../../../scripts/lib/scenarios/load.ts';
import { UUID, appApi, auditRows, errorCode, field, items, text, tickingClock } from './kit.ts';
import type { Api } from './kit.ts';
import { API_START, seedLightUser, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary);
}

/** A few bytes that start like a JPEG (Nett never reads images; the bytes are stored as given). */
const JPEG = base64(new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1]));
/** Another photo (different bytes, so a different receipt). */
const PNG = base64(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]));

describe('files through the app API', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string, kind: 'light' | 'rich' = 'light'): Promise<Setup> {
    const seeded = await (kind === 'rich' ? seedRichUser(label) : seedLightUser(label));
    users.push(seeded.user);
    return { seeded, api: await appApi({ now: tickingClock(API_START) }) };
  }

  it('imports a statement that does not add up as held, with the reason, readable again by id', async () => {
    const s = await setup('app-f-held');
    const bytes = await loadBytes('broken-row-nov-2026', 'combank.csv');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/imports', {
      body: { fileName: 'combank-nov.csv', contentBase64: base64(bytes) },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      status: 'held',
      bankCode: 'combank',
      heldReason: { kind: 'self_check_failed' },
    });
    const again = await s.api.call(s.seeded.user, 'GET', `/v1/imports/${text(reply, 'importId')}`);
    expect(again.body).toStrictEqual(reply.body);
    const rows = await auditRows(s.seeded.user, (r) => [r.action, r.target_type, r.target_id]);
    expect(rows).toStrictEqual([['app.import_statement', 'statement_import', text(reply, 'importId')]]);
  });

  it('records the import as made on the web (via web), not by an agent', async () => {
    const s = await setup('app-f-via');
    const bytes = await loadBytes('broken-row-nov-2026', 'combank.csv');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/imports', {
      body: { fileName: 'combank-nov.csv', mimeType: 'text/csv', contentBase64: base64(bytes) },
    });
    const [original] = await testSql()<{ via: string; storage_path: string }[]>`
      select o.via, o.storage_path from nett.statement_imports i join nett.originals o on o.id = i.original_id
      where i.id = ${text(reply, 'importId')}`;
    expect(original?.via).toBe('web');
    expect(original?.storage_path.startsWith(`${s.seeded.user.userId}/`)).toBe(true);
  });

  it('says a file it already has is a duplicate', async () => {
    const s = await setup('app-f-dup', 'rich');
    const bytes = await loadBytes('two-bank-nov-2026', 'combank.csv');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/imports', {
      body: { fileName: 'combank.csv', contentBase64: base64(bytes) },
    });
    expect(reply.body).toMatchObject({ status: 'duplicate_file' });
    expect(text(reply, 'previousImportId')).toMatch(UUID);
  });

  it('answers a file no bank plug-in reads as failed / unsupported (200, not an error)', async () => {
    const s = await setup('app-f-unreadable');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/imports', {
      body: { fileName: 'notes.txt', contentBase64: btoa('Synthetic notes, not a statement.\n') },
    });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ status: 'failed', heldReason: { kind: 'unsupported' } });
  });

  it('refuses bad base64, an empty file and a file the schema finds too long (audited, nothing stored)', async () => {
    const s = await setup('app-f-bad');
    const replies = await Promise.all([
      s.api.call(s.seeded.user, 'POST', '/v1/imports', { body: { fileName: 'a.csv', contentBase64: '***' } }),
      s.api.call(s.seeded.user, 'POST', '/v1/imports', {
        body: { fileName: 'a.csv', contentBase64: '====' },
      }),
      s.api.call(s.seeded.user, 'POST', '/v1/imports', {
        body: { fileName: 'a.csv', contentBase64: 'A'.repeat(7_000_004) },
      }),
    ]);
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '400 invalid_input',
      '400 invalid_input',
      '400 invalid_input',
    ]);
    const rows = await auditRows(s.seeded.user, (r) => `${r.action} ${r.outcome}`);
    expect(rows).toStrictEqual(Array.from({ length: 3 }, () => 'app.import_statement error'));
  });

  it('refuses a real file body over 7.5 MB even without a Content-Length (413)', async () => {
    const s = await setup('app-f-huge');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/imports', {
      raw: JSON.stringify({ fileName: 'a.csv', contentBase64: 'A'.repeat(7_600_000) }),
    });
    expect(`${reply.status} ${errorCode(reply)}`).toBe('413 payload_too_large');
  });

  it('refuses a JSON body over 64 KB on other routes (413)', async () => {
    const s = await setup('app-f-json');
    const reply = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
      raw: JSON.stringify({ description: 'x'.repeat(70_000) }),
    });
    expect(`${reply.status} ${errorCode(reply)}`).toBe('413 payload_too_large');
  });

  it('attaches a receipt as a new payment, another to it, and the same photo twice only once', async () => {
    const s = await setup('app-f-receipt');
    const created = await s.api.call(s.seeded.user, 'POST', '/v1/receipts', {
      body: {
        fileName: 'receipt.jpg',
        mimeType: 'image/jpeg',
        contentBase64: JPEG,
        extracted: {
          merchant: 'SAMPLE BAKERY',
          total: { minor: 64_000, currency: 'LKR' },
          date: '2026-11-30',
        },
      },
    });
    expect(created.body).toMatchObject({ created: true });
    const existing = text(created, 'transactionId');
    const attached = await s.api.call(s.seeded.user, 'POST', '/v1/receipts', {
      body: { mimeType: 'image/png', contentBase64: PNG, transactionId: existing },
    });
    expect(attached.body).toMatchObject({ created: false, transactionId: existing });
    const same = await s.api.call(s.seeded.user, 'POST', '/v1/receipts', {
      body: {
        mimeType: 'image/jpeg',
        contentBase64: JPEG,
        extracted: { total: { minor: 1, currency: 'LKR' } },
      },
    });
    expect(same.body).toMatchObject({
      created: false,
      transactionId: existing,
      originalId: text(created, 'originalId'),
    });
    const detail = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${existing}`);
    const evidence = items(detail, 'evidence');
    expect(evidence.filter((e) => field(e, 'role') === 'receipt')).toHaveLength(2);
  });

  it('refuses receipt types other than JPEG, PNG and HEIC', async () => {
    const s = await setup('app-f-receipt-type');
    const replies = await Promise.all(
      ['image/webp', 'application/pdf'].map(async (mimeType) =>
        s.api.call(s.seeded.user, 'POST', '/v1/receipts', { body: { mimeType, contentBase64: JPEG } }),
      ),
    );
    expect(replies.map((r) => `${r.status} ${errorCode(r)}`)).toStrictEqual([
      '400 invalid_input',
      '400 invalid_input',
    ]);
  });
});
