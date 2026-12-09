/**
 * The web's statement upload through the one entry the app uses too (`formats.submitStatement`,
 * docs/learned-formats.md §8.3, §8.4, D-135), so the two can't drift: the file is read once, a PDF
 * in-process and only when the person has a saved PDF layout or learning is on; a locked PDF comes
 * back asking for its password; a file nothing reads comes back as the offer to learn it while
 * learning is on; and learning runs when the person asked. The import is audited
 * `web.import_statement` as before, with the file's extension and size; a password is in no audit
 * row, log line or answer.
 */
import 'server-only';
import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';
import { formats, NettError, openAiPorts, withUser } from '@nett/server';
import type { StatementUpload } from '@nett/server/formats.ts';
import { serverEnv } from '@/env';
import type { ActionResult } from '@/lib/data/result';
import { getViewer } from '@/lib/data/viewer';
import {
  getReadSql,
  getSql,
  keepAlive,
  READ_ACQUIRE_TIMEOUT_MS,
  WRITE_ACQUIRE_TIMEOUT_MS,
} from '@/lib/server/db';
import { logServerError } from '@/lib/server/log';
import { toUiError, uiError } from '@/lib/ui-error';
import type { UiErrorOverrides } from '@/lib/ui-error';
import { fixtureImport } from './run-import';
// oxlint-disable-next-line import/max-dependencies -- the web's one upload entry wires the PDF reader, the use-case, the session, the pools and the error words
import { checkStatementFile, mimeTypeFor } from './statement-file';
import type { StatementFiles } from './statement-file';

export interface UploadChoice {
  /** The account the person chose (a file that names none, or the account to learn it for). */
  accountId?: string;
  /** A locked PDF's password, for this read only. */
  password?: string;
  /** Learn the file's layout, with the person's answers so far. */
  learn?: { relearn: boolean; dateOrder?: 'day_first' | 'month_first'; cardOwed?: boolean };
}

const OVERRIDES: UiErrorOverrides = {
  unsupported: {
    title: 'Format not recognised',
    message: 'Nett reads ComBank CSV and Sampath XLSX statement exports. This file looks different.',
  },
  ai_unavailable: {
    title: 'Nett couldn’t learn this layout now',
    message: 'Nothing was imported. Try again later, or add these payments by hand.',
  },
};

/** The server re-checks the file the picker checked; whether a PDF is opened is decided after (§2.5). */
const SERVER_CHECK: StatementFiles = { pdf: true };

/** Whether this person's picker takes PDFs: learning on, or a saved PDF layout (§2.5, §8.3). */
export async function statementFiles(): Promise<StatementFiles> {
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') return { pdf: false };
  if (formats.formatLearningOn()) return { pdf: true };
  try {
    const pdf = await keepAlive(
      withUser(getReadSql(), viewer.actor, async (ctx) => formats.hasPdfLayout(ctx), {
        readOnly: true,
        now: viewer.now,
        acquireTimeoutMs: READ_ACQUIRE_TIMEOUT_MS,
      }),
    );
    return { pdf };
  } catch (error) {
    // The picker then takes what it always took; the server still decides for any file sent.
    logServerError('formats.statement_files', error);
    return { pdf: false };
  }
}

/** Sends the file through the one upload entry; see the module comment. */
export async function submitUpload(file: File, choice: UploadChoice): Promise<ActionResult<StatementUpload>> {
  const check = checkStatementFile(file.name, file.size, SERVER_CHECK);
  if (!check.ok) {
    return {
      ok: false,
      error: {
        code: 'unsupported',
        title: 'Not a statement export',
        message: check.message,
        retryable: false,
      },
    };
  }
  const viewer = await getViewer();
  if (viewer.kind === 'fixture') {
    if (choice.learn !== undefined) return { ok: false, error: uiError('ai_unavailable') };
    return { ok: true, data: { kind: 'imported', result: await fixtureImport(file.name) } };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const upload = await keepAlive(
      formats.submitStatement(getSql(), viewer.actor, openAiPorts(serverEnv().OPENAI_API_KEY ?? null), {
        input: {
          fileName: file.name,
          bytes,
          mimeType: mimeTypeFor(check.extension, file.type),
          via: 'web',
          now: viewer.now,
          ...(choice.accountId === undefined ? {} : { accountId: choice.accountId }),
          ...(choice.password === undefined ? {} : { password: choice.password }),
          ...(choice.learn === undefined ? {} : { learn: choice.learn }),
        },
        deps: {
          readPdf: async (pdf, opts) => readPdfStatementTable(pdf, opts),
          interactive: true,
          importAudit: {
            action: 'web.import_statement',
            now: viewer.now,
            acquireTimeoutMs: WRITE_ACQUIRE_TIMEOUT_MS,
            detail: { extension: check.extension, bytes: file.size },
            target: (r) => (r.importId === null ? undefined : { type: 'statement_import', id: r.importId }),
          },
          learn: { caller: { actor: viewer.actor, audit: { action: 'web.learn_statement_format' } } },
          onOfferError: (error) => {
            logServerError('formats.learn_offer', error);
          },
        },
      }),
    );
    return { ok: true, data: upload };
  } catch (error) {
    if (!(error instanceof NettError)) logServerError('web.import_statement', error);
    return { ok: false, error: toUiError(error, OVERRIDES) };
  }
}
