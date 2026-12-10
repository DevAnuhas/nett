// oxlint-disable import/max-dependencies -- one file proves the PDF function's path end to end, so it gathers the client, the endpoint, the use-case and the fixtures
/**
 * PDFs read by the PDF function (docs/learned-formats.md §7.1, D-135), as every adapter now reads
 * them: the web, the app API and MCP hand the file to `statement-files` through one client. Here
 * the client reaches the function's endpoint in-process with real Requests: a PDF learned and its
 * next month read through it; the function out of reach stores nothing; and a saved layout of
 * another reader version doesn't open a PDF. Each test makes its own user; synthetic data only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';
import { PDF_READER } from '@nett/core/formats/pdf-table.ts';
import { submitStatement } from '../../../src/formats/submit.ts';
import type { StatementUpload, SubmitStatementInput } from '../../../src/formats/submit.ts';
import type { PdfReader } from '../../../src/formats/upload.ts';
import {
  PdfReaderUnavailableError,
  statementFilesKey,
  statementFilesReader,
} from '../../../src/platform/statement-files-client.ts';
import { createStatementFilesHandler } from '../../../src/platform/statement-files-http.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import {
  NOVEMBER,
  OCTOBER,
  STATEMENT_PDF_LAYOUT,
  statementPdf,
} from '../../../../core/test/formats/support/statement-pdfs.ts';
import { ACCOUNT, createBank, deps, NOW, scripted, UNSUPPORTED_MESSAGE } from './learn-kit.ts';

const SECRET_KEY = 'sample-secret-key';
const PROJECT_URL = 'http://functions.test';

/** The PDF function's client, reaching its endpoint in-process; counts the requests it sends. */
async function functionReader(): Promise<{ read: PdfReader; requests: () => number }> {
  const handler = createStatementFilesHandler({ keys: [await statementFilesKey(SECRET_KEY)] });
  let sent = 0;
  const send: typeof fetch = async (input, init) => {
    sent += 1;
    return handler(new Request(input, init));
  };
  return { read: statementFilesReader(PROJECT_URL, SECRET_KEY, send), requests: () => sent };
}

/** The reader in-process, counting what it opens (only to learn a layout to read later). */
function inProcess(): { read: PdfReader; opened: () => number } {
  let opened = 0;
  return {
    read: async (bytes, opts) => {
      opened += 1;
      return readPdfStatementTable(bytes, opts);
    },
    opened: () => opened,
  };
}

async function submit(
  user: TestUser,
  file: Partial<SubmitStatementInput> & { bytes: Uint8Array },
  seams: { on: boolean; readPdf: PdfReader; steps?: string[] },
): Promise<StatementUpload> {
  const model = scripted(STATEMENT_PDF_LAYOUT, seams.steps ?? []);
  const actor = { type: 'web', userId: user.userId } as const;
  return submitStatement(testSql(), actor, seams.on ? model.ports : null, {
    input: { fileName: 'statement.pdf', mimeType: 'application/pdf', via: 'test', now: NOW, ...file },
    deps: {
      readPdf: seams.readPdf,
      interactive: true,
      importAudit: { action: 'test.import_statement' },
      learn: {
        caller: { actor, audit: { action: 'web.learn_statement_format' } },
        deps: deps(model.steps, { on: () => seams.on }),
      },
      offer: { on: () => seams.on, gateOpen: async () => true },
      on: () => seams.on,
    },
  });
}

/** The PDF function out of reach, as its client reports it. */
const unreachable: PdfReader = async () => {
  throw new PdfReaderUnavailableError('unreachable');
};

async function stored(user: TestUser): Promise<{ originals: number; imports: number }> {
  const [row] = await asUser(user, async (ctx) => [
    ...(await ctx.tx<{ originals: number; imports: number }[]>`
      select (select count(*)::int from nett.originals) as originals,
             (select count(*)::int from nett.statement_imports) as imports`),
  ]);
  return row ?? { originals: -1, imports: -1 };
}

describe('statement PDFs through the PDF function', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string): Promise<{ user: TestUser; bank: string }> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    return { user, bank };
  }

  it('learns a PDF through the function, then reads its next month with learning off', async () => {
    const { user, bank } = await setup('pdf-fn-learn');
    const fn = await functionReader();
    await expect(
      submit(
        user,
        { bytes: statementPdf(OCTOBER), accountId: bank, learn: {} },
        { on: true, readPdf: fn.read },
      ),
    ).resolves.toMatchObject({
      kind: 'imported',
      result: { status: 'reconciled', format: 'learned-pdf_text-v1' },
    });
    await expect(
      submit(
        user,
        { bytes: statementPdf(NOVEMBER), fileName: 'november.pdf' },
        { on: false, readPdf: fn.read },
      ),
    ).resolves.toMatchObject({
      kind: 'imported',
      result: { status: 'reconciled', closing: { minor: 31_040_000 } },
    });
    expect(fn.requests()).toBe(2);
  });

  it('stores nothing when the PDF function is out of reach, and says so to the caller', async () => {
    const { user } = await setup('pdf-fn-unreachable');
    await expect(
      submit(user, { bytes: statementPdf(OCTOBER) }, { on: true, readPdf: unreachable }),
    ).rejects.toThrow(PdfReaderUnavailableError);
    await expect(stored(user)).resolves.toStrictEqual({ originals: 0, imports: 0 });
  });

  it('doesn’t open a PDF for a saved layout another reader version made', async () => {
    const { user, bank } = await setup('pdf-fn-reader');
    await submit(
      user,
      { bytes: statementPdf(OCTOBER), accountId: bank, learn: {} },
      { on: true, readPdf: inProcess().read },
    );
    // The reader moves on: the saved layout names the version before it.
    await testSql()`
      update nett.learned_formats set template = jsonb_set(template, '{reader}', to_jsonb(${`${PDF_READER}-old`}::text))
      where owner_id = ${user.userId} and template ->> 'container' = 'pdf_text'`;
    const reads = inProcess();
    await expect(
      submit(
        user,
        { bytes: statementPdf(NOVEMBER), fileName: 'november.pdf' },
        { on: false, readPdf: reads.read },
      ),
    ).resolves.toMatchObject({
      kind: 'imported',
      result: { status: 'failed', heldReason: { kind: 'unsupported', message: UNSUPPORTED_MESSAGE } },
    });
    expect(reads.opened()).toBe(0);
  });
});
