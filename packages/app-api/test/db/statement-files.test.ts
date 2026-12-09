// oxlint-disable import/max-dependencies -- one file proves the capability route end to end, so it gathers the server kit, the PDF fixtures and the app kit
/**
 * `POST /v1/imports?capability=statement-files-v1` (docs/learned-formats.md §8.4, D-135): without
 * the capability the route answers exactly as today and opens no PDF; with it, each answer
 * (`imported`, `needs_password`, `offer_learn`), learning a PDF and reading its next month with
 * no call, a locked PDF's password kept nowhere, and every refusal: bad input, learning off, the
 * learning rate, and the PDF function out of reach. The model is a recorded synthetic answer;
 * learning's switch, gate and spend are seams (learn-kit.ts). Each test makes its own user.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { LEARNING_SENT } from '@nett/core/ai-disclosure.ts';
import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';
import { NettError } from '@nett/server/errors.ts';
import type { PdfReader } from '@nett/server/formats/upload.ts';
import { PdfReaderUnavailableError } from '@nett/server/platform/statement-files-client.ts';
import { createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  ACCOUNT,
  createBank,
  deps,
  NOW,
  scripted,
  UNSUPPORTED_MESSAGE,
} from '../../../server/test/db/formats/learn-kit.ts';
import type { Scripted } from '../../../server/test/db/formats/learn-kit.ts';
import {
  NOVEMBER,
  OCTOBER,
  STATEMENT_PDF_LAYOUT,
  statementPdf,
} from '../../../core/test/formats/support/statement-pdfs.ts';
import { appApi, appAudit, errorCode, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';

const CAPABILITY = { capability: 'statement-files-v1' };
const PASSWORD = 'Sample-Pass-2026';

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary);
}

interface Reads {
  read: PdfReader;
  count: () => number;
}

/** The in-process reader in place of the PDF function, counting the PDFs it opens. */
function reader(): Reads {
  let opened = 0;
  return {
    read: async (bytes, opts) => {
      opened += 1;
      return readPdfStatementTable(bytes, opts);
    },
    count: () => opened,
  };
}

interface Setup {
  user: TestUser;
  bank: string;
}

/** An app API with learning on or off (the seams), the model scripted, the reader counted. */
async function api(
  on: boolean,
  model: Scripted | null,
  reads: Reads,
  over: { reserve?: () => Promise<never> } = {},
): Promise<Api> {
  const steps = model?.steps ?? [];
  return appApi({
    now: tickingClock(NOW),
    ...(model === null ? {} : { ai: model.ports }),
    readPdf: reads.read,
    statementSeams: {
      learn: deps(steps, {
        on: () => on,
        ...(over.reserve === undefined ? {} : { reserveBudget: over.reserve }),
      }),
      offer: { on: () => on, gateOpen: async () => true },
      on: () => on,
    },
  });
}

async function upload(
  app: Api,
  user: TestUser,
  body: Record<string, unknown>,
  query: Record<string, string> = CAPABILITY,
): Promise<Reply> {
  return app.call(user, 'POST', '/v1/imports', { query, body: { fileName: 'statement.pdf', ...body } });
}

/** The user's app audit rows as `[action, outcome, detail]`. */
async function auditCodes(user: TestUser): Promise<unknown[][]> {
  const rows = await appAudit(user);
  return rows.map((row) => [row.action, row.outcome, row.detail]);
}

const october = (): string => base64(statementPdf(OCTOBER));
const lockedOctober = (): string =>
  base64(statementPdf(OCTOBER, { encrypt: { method: 'rc4-128', userPassword: PASSWORD } }));

describe('statement files through the app API', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<Setup> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    return { user, bank };
  }

  it.each<{ name: string; query: Record<string, string> }>([
    { name: 'no capability', query: {} },
    { name: 'another capability', query: { capability: 'ai-settings-v1' } },
    { name: 'one value naming two capabilities', query: { capability: 'statement-files-v1,ai-settings-v1' } },
  ])('with $name, a PDF fails exactly as today and is never opened', async ({ query }) => {
    const { user } = await setup('app-sf-today');
    const reads = reader();
    const app = await api(true, scripted(STATEMENT_PDF_LAYOUT), reads);
    const reply = await upload(app, user, { contentBase64: october() }, query);
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({
      status: 'failed',
      heldReason: { kind: 'unsupported', message: UNSUPPORTED_MESSAGE },
    });
    expect(reads.count()).toBe(0);
  });

  it('with learning off and no PDF layout, a PDF is today’s import and is never opened', async () => {
    const { user } = await setup('app-sf-off');
    const reads = reader();
    const app = await api(false, scripted(STATEMENT_PDF_LAYOUT), reads);
    const reply = await upload(app, user, { contentBase64: october() });
    expect(reply.body).toMatchObject({
      kind: 'imported',
      result: { status: 'failed', heldReason: { kind: 'unsupported', message: UNSUPPORTED_MESSAGE } },
    });
    expect(reads.count()).toBe(0);
  });

  it('offers to learn a PDF nothing reads, in the disclosure’s own words, with the account choice', async () => {
    const { user, bank } = await setup('app-sf-offer');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const app = await api(true, model, reader());
    const reply = await upload(app, user, { contentBase64: october() });
    expect(reply.body).toMatchObject({
      kind: 'offer_learn',
      sent: [LEARNING_SENT.statements, LEARNING_SENT.repeats],
      offer: { accounts: [{ id: bank }] },
    });
    expect(model.requests).toHaveLength(0);
  });

  it('learns a PDF when asked, then reads its next month with learning off and no call', async () => {
    const { user, bank } = await setup('app-sf-learn');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const learned = await upload(await api(true, model, reader()), user, {
      contentBase64: october(),
      accountId: bank,
      learn: {},
    });
    expect(learned.body).toMatchObject({
      kind: 'imported',
      result: { status: 'reconciled', format: 'learned-pdf_text-v1' },
    });
    const reads = reader();
    const next = await upload(await api(false, null, reads), user, {
      fileName: 'november.pdf',
      contentBase64: base64(statementPdf(NOVEMBER)),
    });
    expect(next.body).toMatchObject({ kind: 'imported', result: { status: 'reconciled' } });
    expect([reads.count(), model.requests.length]).toStrictEqual([1, 1]);
    const audit = await appAudit(user);
    expect(audit.map((row) => `${row.action} ${row.outcome}`)).toStrictEqual([
      'app.learn_statement_format ok',
      'app.import_statement ok',
    ]);
  });

  it('asks for a locked PDF’s password, then says when it is wrong, storing nothing', async () => {
    const { user } = await setup('app-sf-locked');
    const app = await api(true, scripted(STATEMENT_PDF_LAYOUT), reader());
    const asked = await upload(app, user, { contentBase64: lockedOctober() });
    expect(asked.body).toMatchObject({ kind: 'needs_password', wrong: false });
    const wrong = await upload(app, user, { contentBase64: lockedOctober(), password: 'Sample-Pass-2025' });
    expect(wrong.body).toMatchObject({ kind: 'needs_password', wrong: true });
    await expect(appAudit(user)).resolves.toStrictEqual([]);
  });

  it('opens a locked PDF with its password and keeps the password in no answer or audit row', async () => {
    const { user, bank } = await setup('app-sf-password');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const reply = await upload(await api(true, model, reader()), user, {
      contentBase64: lockedOctober(),
      password: PASSWORD,
      accountId: bank,
      learn: {},
    });
    expect(reply.body).toMatchObject({ kind: 'imported', result: { status: 'reconciled' } });
    const seen = JSON.stringify([reply.body, await appAudit(user), model.requests]);
    expect(seen).not.toContain(PASSWORD);
  });

  it('refuses to learn while learning is off: ai_unavailable, reason off (409)', async () => {
    const { user, bank } = await setup('app-sf-learn-off');
    const reads = reader();
    const reply = await upload(await api(false, scripted(STATEMENT_PDF_LAYOUT), reads), user, {
      contentBase64: october(),
      accountId: bank,
      learn: {},
    });
    expect([reply.status, reply.body]).toMatchObject([
      409,
      { error: { code: 'ai_unavailable', reason: 'off' } },
    ]);
    expect(reads.count()).toBe(0);
  });

  it('refuses a learning request over the day’s rate with 429 and Retry-After', async () => {
    const { user, bank } = await setup('app-sf-rate');
    const app = await api(true, scripted(STATEMENT_PDF_LAYOUT), reader(), {
      reserve: async () => {
        throw new NettError('rate_limited', 'Nett learned 10 new layouts for you in the last day.', {
          retryAfter: 120,
        });
      },
    });
    const reply = await upload(app, user, { contentBase64: october(), accountId: bank, learn: {} });
    expect([reply.status, errorCode(reply), reply.headers.get('retry-after')]).toStrictEqual([
      429,
      'rate_limited',
      '120',
    ]);
  });

  it.each([
    { name: 'a request to learn without an account', body: { learn: {} } },
    { name: 'an empty password', body: { password: '' } },
    { name: 'a password over 128 characters', body: { password: 'x'.repeat(129) } },
    { name: 'an unknown date order', body: { learn: { dateOrder: 'year_first' } } },
  ])('refuses $name with 400, audited by its code only', async ({ body }) => {
    const { user } = await setup('app-sf-invalid');
    const reply = await upload(await api(true, null, reader()), user, { contentBase64: october(), ...body });
    expect([reply.status, errorCode(reply)]).toStrictEqual([400, 'invalid_input']);
    await expect(auditCodes(user)).resolves.toStrictEqual([
      ['app.import_statement', 'error', { error: 'invalid_input' }],
    ]);
  });

  it('answers 503 with Retry-After when the PDF function is out of reach, audited by its code only', async () => {
    const { user } = await setup('app-sf-unreachable');
    const app = await appApi({
      now: tickingClock(NOW),
      readPdf: async () => {
        throw new PdfReaderUnavailableError('unreachable');
      },
      statementSeams: { on: () => true },
    });
    const reply = await upload(app, user, { contentBase64: october() });
    expect([reply.status, errorCode(reply), reply.headers.get('retry-after')]).toStrictEqual([
      503,
      'unavailable',
      '30',
    ]);
    await expect(auditCodes(user)).resolves.toStrictEqual([
      ['app.import_statement', 'error', { error: 'unavailable' }],
    ]);
  });
});
