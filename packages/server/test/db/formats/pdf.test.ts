// oxlint-disable import/max-dependencies -- one file proves the upload entry for every kind of file, so it gathers each fixture
/**
 * PDF statements through the one upload entry (docs/learned-formats.md §2.5, §7, §8.3, D-135):
 * with the switch off and no saved PDF layout an upload is today's import, file for file, and no
 * PDF is opened; a PDF layout is learned once and the next month read by code alone, even with
 * learning off; a locked PDF asks for its password, storing nothing until it opens, and the
 * password is kept nowhere; an agent never takes one; a scan is refused with its words.
 * Each test makes its own users; synthetic statements only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import {
  bytesOf,
  SAMPLE_BANK_CSV,
  SAMPLE_BANK_LAYOUT,
  sampleXlsx,
} from '@nett/core/formats/fixtures/statements.ts';
import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';
import { writeComBankCsv } from '@nett/core/parsers/banks/combank/fixtures/statement.ts';
import type { ImportResult } from '../../../src/contracts.ts';
import type { AiPorts } from '../../../src/contracts-ai-model.ts';
import { submitStatement } from '../../../src/formats/submit.ts';
import type { StatementUpload, SubmitStatementInput } from '../../../src/formats/submit.ts';
import { LOCKED_FOR_AGENTS, PDF_WORDS } from '../../../src/formats/upload.ts';
import type { PdfReader } from '../../../src/formats/upload.ts';
import { importStatement } from '../../../src/imports.ts';
import { asUser, createTestUser, deleteTestUsers, testSql } from '../helpers.ts';
import type { TestUser } from '../helpers.ts';
import { writePdf } from '../../../../core/test/formats/support/pdf-writer.ts';
import {
  NOVEMBER,
  OCTOBER,
  STATEMENT_PDF_LAYOUT,
  statementPdf,
} from '../../../../core/test/formats/support/statement-pdfs.ts';
import { ACCOUNT, createBank, deps, learn, NOW, scripted } from './learn-kit.ts';

/** A synthetic PDF password: never stored, never in the audit log. */
const PASSWORD = 'Sample-Pass-2026';
const PDF = 'application/pdf';

interface Reads {
  read: PdfReader;
  count: () => number;
}

/** The in-process reader, counting the PDFs it opens. */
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

/** The import an upload ended as; anything else fails the test. */
function imported(upload: StatementUpload): ImportResult {
  if (upload.kind !== 'imported') throw new Error(`expected an import, got ${upload.kind}`);
  return upload.result;
}

/** What learning sends, as the offer shows it; anything but an offer fails the test. */
function sentWith(upload: StatementUpload): string[] {
  if (upload.kind !== 'offer_learn') throw new Error(`expected an offer, got ${upload.kind}`);
  return upload.sent;
}

/** A result without what differs between two people's imports of the same file. */
function comparable(result: ImportResult): unknown {
  const { importId: _id, createdAt: _at, previousImportId: _previous, account, ...rest } = result;
  return { ...rest, account: account === null ? null : account.name };
}

interface OffFile {
  name: string;
  fileName: string;
  mimeType: string;
  bytes: () => Uint8Array;
}

const COMBANK = '8000000001';

const OFF_FILES: OffFile[] = [
  {
    name: 'a CSV nothing reads',
    fileName: 'statement.csv',
    mimeType: 'text/csv',
    bytes: () => bytesOf(SAMPLE_BANK_CSV),
  },
  {
    name: 'a CSV a plug-in reads',
    fileName: 'statement.csv',
    mimeType: 'text/csv',
    bytes: () =>
      bytesOf(
        writeComBankCsv({
          accountNumber: COMBANK,
          currency: 'LKR',
          opening: 1_200_000,
          rows: [
            {
              txnDate: '2026-11-03',
              valueDate: '2026-11-03',
              description: 'PURCHASE SAMPLE SHOP',
              amount: -100_000,
            },
          ],
        }).text,
      ),
  },
  {
    name: 'an XLSX',
    fileName: 'statement.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    bytes: () => sampleXlsx(),
  },
  { name: 'a text PDF', fileName: 'statement.pdf', mimeType: PDF, bytes: () => statementPdf(OCTOBER) },
  {
    name: 'a locked PDF',
    fileName: 'statement.pdf',
    mimeType: PDF,
    bytes: () => statementPdf(OCTOBER, { encrypt: { method: 'rc4-128', userPassword: PASSWORD } }),
  },
  {
    name: 'a scan',
    fileName: 'statement.pdf',
    mimeType: PDF,
    bytes: () => writePdf({ pages: [{ pictures: [{ x: 0, y: 0, width: 595, height: 842 }] }] }),
  },
];

interface Seams {
  on: boolean;
  ports?: AiPorts | null;
  reads?: Reads;
  interactive?: boolean;
  steps?: string[];
}

async function submit(
  user: TestUser,
  file: Partial<SubmitStatementInput> & { bytes: Uint8Array },
  seams: Seams,
): Promise<StatementUpload> {
  const actor = { type: 'web', userId: user.userId } as const;
  return submitStatement(testSql(), actor, seams.ports ?? null, {
    input: { fileName: 'statement.pdf', mimeType: PDF, via: 'test', now: NOW, ...file },
    deps: {
      readPdf: (seams.reads ?? reader()).read,
      interactive: seams.interactive ?? true,
      importAudit: { action: 'test.import_statement' },
      learn: {
        caller: { actor, audit: { action: 'web.learn_statement_format' } },
        deps: deps(seams.steps ?? [], { on: () => seams.on }),
      },
      offer: { on: () => seams.on, gateOpen: async () => true },
      on: () => seams.on,
    },
  });
}

async function storedOriginals(user: TestUser): Promise<number> {
  const [row] = await asUser(user, async (ctx) => [
    ...(await ctx.tx<{ n: number }[]>`select count(*)::int as n from nett.originals`),
  ]);
  return row?.n ?? -1;
}

/** Where the password could leak to: the audit log, the originals' parse notes, the imports. */
async function mentionsOfPassword(user: TestUser): Promise<number> {
  const [row] = await asUser(user, async (ctx) => [
    ...(await ctx.tx<{ n: number }[]>`
      select ((select count(*) from nett.audit_log where detail::text like ${`%${PASSWORD}%`})
            + (select count(*) from nett.originals
                where parse::text like ${`%${PASSWORD}%`} or coalesce(file_name, '') like ${`%${PASSWORD}%`})
            + (select count(*) from nett.statement_imports where held_reason::text like ${`%${PASSWORD}%`}))::int as n`),
  ]);
  return row?.n ?? -1;
}

describe('statement uploads with PDFs', () => {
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
    await createBank(user, {
      name: 'Sample ComBank',
      bankCode: 'combank',
      aliases: [{ kind: 'account_number', value: COMBANK }],
    });
    return { user, bank };
  }

  it.each(OFF_FILES)('with the switch off, $name is today’s import, and no PDF is opened', async (file) => {
    const [submitted, direct] = await Promise.all([setup('pdf-off-a'), setup('pdf-off-b')]);
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const reads = reader();
    const upload = await submit(
      submitted.user,
      { bytes: file.bytes(), fileName: file.fileName, mimeType: file.mimeType },
      { on: false, ports: model.ports, reads, steps: model.steps },
    );
    const today = await asUser(
      direct.user,
      async (ctx) =>
        importStatement(ctx, {
          bytes: file.bytes(),
          fileName: file.fileName,
          mimeType: file.mimeType,
          via: 'test',
        }),
      { now: NOW },
    );
    expect(comparable(imported(upload))).toStrictEqual(comparable(today));
    expect(reads.count()).toBe(0);
    expect(model.steps).toStrictEqual([]);
  });

  it('with learning off, a saved spreadsheet layout doesn’t open a PDF', async () => {
    const { user, bank } = await setup('pdf-off-csv-layout');
    const model = scripted(SAMPLE_BANK_LAYOUT);
    await learn(user, { bank, csv: SAMPLE_BANK_CSV, ports: model.ports, deps: deps(model.steps) });
    const reads = reader();
    await expect(submit(user, { bytes: statementPdf(OCTOBER) }, { on: false, reads })).resolves.toMatchObject(
      {
        kind: 'imported',
        result: { status: 'failed' },
      },
    );
    expect(reads.count()).toBe(0);
  });

  it('with learning off, a request to learn a PDF is refused before it is opened or a request built', async () => {
    const { user, bank } = await setup('pdf-learn-off');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const reads = reader();
    await expect(
      submit(
        user,
        { bytes: statementPdf(OCTOBER), accountId: bank, learn: {} },
        { on: false, ports: model.ports, reads, steps: model.steps },
      ),
    ).rejects.toMatchObject({ code: 'ai_unavailable', detail: { reason: 'off' } });
    expect(reads.count()).toBe(0);
    expect(model.steps).toStrictEqual([]);
    await expect(storedOriginals(user)).resolves.toBe(0);
  });

  it('learns a PDF layout once, then reads the next month with learning off and no call', async () => {
    const { user, bank } = await setup('pdf-learn');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    await expect(
      submit(
        user,
        { bytes: statementPdf(OCTOBER), accountId: bank, learn: {} },
        { on: true, ports: model.ports, steps: model.steps },
      ),
    ).resolves.toMatchObject({
      kind: 'imported',
      result: { status: 'reconciled', format: 'learned-pdf_text-v1', closing: { minor: 16_370_000 } },
    });
    const reads = reader();
    const later: string[] = [];
    await expect(
      submit(user, { bytes: statementPdf(NOVEMBER) }, { on: false, ports: model.ports, reads, steps: later }),
    ).resolves.toMatchObject({
      kind: 'imported',
      result: { status: 'reconciled', format: 'learned-pdf_text-v1', closing: { minor: 31_040_000 } },
    });
    expect(reads.count()).toBe(1);
    expect(model.requests).toHaveLength(1);
    expect(later).toStrictEqual([]);
  });

  it('offers to learn a PDF nothing reads while learning is on, saying what is sent', async () => {
    const { user } = await setup('pdf-offer');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const offered = await submit(user, { bytes: statementPdf(OCTOBER) }, { on: true, ports: model.ports });
    expect(sentWith(offered)[0]).toContain('as one sheet');
    expect(model.requests).toHaveLength(0);
    await expect(storedOriginals(user)).resolves.toBe(0);
  });

  it('asks for a locked PDF’s password, again when it’s wrong, storing nothing', async () => {
    const { user } = await setup('pdf-locked');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const locked = statementPdf(OCTOBER, { encrypt: { method: 'rc4-128', userPassword: PASSWORD } });
    await expect(submit(user, { bytes: locked }, { on: true, ports: model.ports })).resolves.toStrictEqual({
      kind: 'needs_password',
      wrong: false,
      message: PDF_WORDS.locked,
    });
    await expect(
      submit(user, { bytes: locked, password: 'Sample-Pass-2025' }, { on: true, ports: model.ports }),
    ).resolves.toStrictEqual({ kind: 'needs_password', wrong: true, message: PDF_WORDS.wrong_password });
    await expect(storedOriginals(user)).resolves.toBe(0);
  });

  it('learns a locked PDF with its password, keeping the password nowhere', async () => {
    const { user, bank } = await setup('pdf-locked-learn');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const locked = statementPdf(OCTOBER, { encrypt: { method: 'rc4-128', userPassword: PASSWORD } });
    await expect(
      submit(
        user,
        { bytes: locked, password: PASSWORD, accountId: bank, learn: {} },
        { on: true, ports: model.ports, steps: model.steps },
      ),
    ).resolves.toMatchObject({ kind: 'imported', result: { status: 'reconciled' } });
    expect(JSON.stringify(model.requests)).not.toContain(PASSWORD);
    await expect(mentionsOfPassword(user)).resolves.toBe(0);
  });

  it('reads a locked PDF with a saved layout and learning off, once the password is given', async () => {
    const { user, bank } = await setup('pdf-locked-later');
    const model = scripted(STATEMENT_PDF_LAYOUT);
    await submit(
      user,
      { bytes: statementPdf(OCTOBER), accountId: bank, learn: {} },
      { on: true, ports: model.ports, steps: model.steps },
    );
    const locked = statementPdf(NOVEMBER, { encrypt: { method: 'aes-256', userPassword: PASSWORD } });
    await expect(submit(user, { bytes: locked }, { on: false })).resolves.toMatchObject({
      kind: 'needs_password',
      wrong: false,
    });
    await expect(submit(user, { bytes: locked, password: PASSWORD }, { on: false })).resolves.toMatchObject({
      kind: 'imported',
      result: { status: 'reconciled', closing: { minor: 31_040_000 } },
    });
    await expect(mentionsOfPassword(user)).resolves.toBe(0);
  });

  it('never takes a password for an agent: a locked PDF is refused with words', async () => {
    const { user } = await setup('pdf-agent');
    const reads = reader();
    const locked = statementPdf(OCTOBER, { encrypt: { method: 'aes-256', userPassword: PASSWORD } });
    await expect(
      submit(user, { bytes: locked, password: PASSWORD }, { on: true, interactive: false, reads }),
    ).resolves.toMatchObject({
      kind: 'imported',
      result: { status: 'failed', heldReason: { kind: 'unsupported', message: LOCKED_FOR_AGENTS } },
    });
    // Opened without the password it was given, so it stayed locked.
    expect(reads.count()).toBe(1);
    await expect(mentionsOfPassword(user)).resolves.toBe(0);
  });

  it('refuses a scan with its words, stored as a failed import', async () => {
    const { user } = await setup('pdf-scan');
    const scan = writePdf({ pages: [{ pictures: [{ x: 0, y: 0, width: 595, height: 842 }] }] });
    await expect(submit(user, { bytes: scan }, { on: true })).resolves.toMatchObject({
      kind: 'imported',
      result: { status: 'failed', heldReason: { kind: 'unsupported', message: PDF_WORDS.scan } },
    });
    await expect(storedOriginals(user)).resolves.toBe(1);
  });
});
