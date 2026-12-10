/**
 * The switch-off proofs (docs/learned-formats.md §2.5, §10) as plain functions, so vitest
 * (learn-off.test.ts) and `deno test` (learn-off.deno.ts, the app API's runtime) run the same
 * cases for a CSV, an XLSX and a PDF: under the real FORMAT_LEARNING, with a database that refuses
 * every use and a model port that records every call, learning refuses before it reads, builds or
 * sends anything, and the offer answers nothing. A locked PDF opened with its password, then
 * refused, leaves the password in nothing the test captured. Synthetic statements only.
 */
import {
  bytesOf,
  SAMPLE_BANK_CSV,
  SAMPLE_BANK_LAYOUT,
  sampleXlsx,
} from '@nett/core/formats/fixtures/statements.ts';
import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';
import type { AiPorts } from '../../../../src/contracts-ai-model.ts';
import type { Ctx, Sql } from '../../../../src/db.ts';
import { NettError } from '../../../../src/errors.ts';
import { learnStatementFormat, LEARN_DEPS } from '../../../../src/formats/learn-statement.ts';
import type { LearnDeps } from '../../../../src/formats/learn-statement.ts';
import { learnOffer } from '../../../../src/formats/offer.ts';
import { submitStatement } from '../../../../src/formats/submit.ts';
import { OCTOBER, statementPdf } from '../../../../../core/test/formats/support/statement-pdfs.ts';

/** A synthetic password, distinct enough that a search for it finds only it. */
export const PASSWORD = 'Sample-Pass-2026';

const NOW = new Date('2026-12-09T10:00:00+05:30');

export interface OffFile {
  name: string;
  fileName: string;
  mimeType: string;
  bytes: () => Uint8Array;
}

export const OFF_FILES: readonly OffFile[] = [
  { name: 'a CSV', fileName: 'statement.csv', mimeType: 'text/csv', bytes: () => bytesOf(SAMPLE_BANK_CSV) },
  {
    name: 'an XLSX',
    fileName: 'statement.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    bytes: () => sampleXlsx(),
  },
  {
    name: 'a PDF',
    fileName: 'statement.pdf',
    mimeType: 'application/pdf',
    bytes: () => statementPdf(OCTOBER),
  },
];

/** What a run touched: the database, the model port, the request builder, the console. */
export interface Watched {
  /** The database's methods asked for, in order ('query' for a call). */
  touched: string[];
  /** Calls the model port received. */
  calls: string[];
  /** Times the request builder ran. */
  built: number;
  /** Everything written to the console while it ran. */
  logs: string[];
  /** The error it ended with, flattened; null when it returned. */
  error: { code: string | null; reason: unknown; text: string } | null;
}

function emptyWatch(): Watched {
  return { touched: [], calls: [], built: 0, logs: [], error: null };
}

/** A database that records what was asked of it and refuses every use. */
function recordingSql(touched: string[]): Sql {
  const handler: ProxyHandler<() => null> = {
    apply: () => {
      touched.push('query');
      throw new Error('no database in a unit test');
    },
    get: (_target, property) => {
      touched.push(String(property));
      throw new Error('no database in a unit test');
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in that refuses every use
  return new Proxy(() => null, handler) as unknown as Sql;
}

function recordingPorts(calls: string[]): AiPorts {
  return {
    model: {
      decideCategory: async () => {
        calls.push('category');
        throw new Error('unused');
      },
      readExplanation: async () => {
        calls.push('explanation');
        throw new Error('unused');
      },
    },
    formats: {
      learnSmsTemplate: async () => {
        calls.push('learn sms');
        throw new Error('unused');
      },
      learnStatementLayout: async () => {
        calls.push('learn');
        return {
          value: SAMPLE_BANK_LAYOUT,
          usage: { model: 'gpt-6-luna', inputTokens: 1, outputTokens: 1, latencyMs: 1 },
        };
      },
    },
  };
}

/** The real seams (the real switch, under the real FORMAT_LEARNING), with the builder watched. */
function watchedDeps(seen: Watched): LearnDeps {
  return {
    ...LEARN_DEPS,
    buildRequest: (sample, owner) => {
      seen.built += 1;
      return LEARN_DEPS.buildRequest(sample, owner);
    },
  };
}

function flatten(error: unknown): Watched['error'] {
  if (error instanceof NettError) {
    return {
      code: error.code,
      reason: error.detail?.reason,
      text: `${error.name} ${error.message} ${JSON.stringify(error.detail ?? {})} ${error.stack ?? ''}`,
    };
  }
  const text = error instanceof Error ? `${error.name} ${error.message} ${error.stack ?? ''}` : String(error);
  return { code: null, reason: null, text };
}

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;

/** Runs `fn` with the console recorded into `logs`, putting it back however `fn` ends. */
async function withConsole(logs: string[], fn: () => Promise<unknown>): Promise<unknown> {
  const saved = CONSOLE_METHODS.map((m) => [m, console[m]] as const);
  for (const m of CONSOLE_METHODS) {
    console[m] = (...args: unknown[]) => {
      logs.push(
        args.map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ''}` : String(a))).join(' '),
      );
    };
  }
  try {
    return await fn();
  } finally {
    for (const [m, original] of saved) console[m] = original;
  }
}

async function watch(fn: (w: Watched) => Promise<unknown>): Promise<Watched> {
  const w = emptyWatch();
  try {
    await withConsole(w.logs, async () => fn(w));
  } catch (error) {
    w.error = flatten(error);
  }
  return w;
}

const actor = (): { type: 'web'; userId: string } => ({ type: 'web', userId: crypto.randomUUID() });

/** Asks to learn the file with learning off: it must refuse before touching anything else. */
export async function learnWithLearningOff(file: OffFile): Promise<Watched> {
  return watch(async (w) =>
    learnStatementFormat(
      recordingSql(w.touched),
      { actor: actor(), audit: { action: 'web.learn_statement_format' } },
      recordingPorts(w.calls),
      {
        input: {
          fileName: file.fileName,
          bytes: file.bytes(),
          mimeType: file.mimeType,
          accountId: crypto.randomUUID(),
          via: 'test',
          now: NOW,
        },
        deps: watchedDeps(w),
      },
    ),
  );
}

/** The upload's offer with learning off, given a model port: nothing offered, nothing read. */
export async function offerWithLearningOff(file: OffFile): Promise<{ offer: unknown; watched: Watched }> {
  let offer: unknown = 'not asked';
  const watched = await watch(async (w) => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only tx is reachable, and it refuses every use
    const ctx = { tx: recordingSql(w.touched) } as unknown as Ctx;
    offer = await learnOffer(ctx, recordingPorts(w.calls), { fileName: file.fileName, bytes: file.bytes() });
  });
  return { offer, watched };
}

/**
 * A locked PDF sent with its password and a request to learn, while learning is off. `on` stands
 * for a saved PDF layout (finding one needs the database), so the file is opened with the password;
 * then learning refuses. Returns what was watched and whether the PDF was opened.
 */
export async function lockedPdfWithLearningOff(): Promise<{ watched: Watched; opened: number }> {
  let opened = 0;
  const watched = await watch(async (w) => {
    const who = actor();
    return submitStatement(recordingSql(w.touched), who, recordingPorts(w.calls), {
      input: {
        fileName: 'statement.pdf',
        bytes: statementPdf(OCTOBER, { encrypt: { method: 'aes-256', userPassword: PASSWORD } }),
        mimeType: 'application/pdf',
        accountId: crypto.randomUUID(),
        via: 'test',
        password: PASSWORD,
        learn: {},
        now: NOW,
      },
      deps: {
        readPdf: async (bytes, opts) => {
          opened += 1;
          return readPdfStatementTable(bytes, opts);
        },
        interactive: true,
        importAudit: { action: 'test.import_statement' },
        learn: {
          caller: { actor: who, audit: { action: 'web.learn_statement_format' } },
          deps: watchedDeps(w),
        },
        on: () => true,
      },
    });
  });
  return { watched, opened };
}

/**
 * Where the password could have gone in a watched run: its error, its logs, the model port's calls
 * and the names of what the database was asked for. Not the values a query or audit row would
 * carry: this database refuses every use before any value reaches it. The proof that no audit row,
 * stored original or import holds the password is the database tests, which search every one
 * (packages/server/test/db/formats/pdf.test.ts, packages/app-api/test/db/statement-files.test.ts).
 */
export function mentionsOfPassword(watched: Watched): number {
  const seen = [watched.error?.text ?? '', ...watched.logs, ...watched.touched, ...watched.calls];
  return seen.filter((s) => s.includes(PASSWORD)).length;
}
