/**
 * Statement files on the iPhone, the same features as the web (docs/learned-formats.md §8.4,
 * D-135): `POST /v1/imports?capability=statement-files-v1` takes a PDF, a locked PDF's password
 * and a request to learn a layout, and answers what happens next through the one use-case the web
 * calls (`formats.submitStatement`): `imported`, `needs_password` or `offer_learn`. A call without
 * the capability gets the route it always had (endpoints.ts), so installed builds see a PDF fail
 * with today's words.
 *
 * An own route: a PDF is read by the PDF function outside any transaction, and learning runs its
 * own transactions; the import is audited `app.import_statement` as today and learning
 * `app.learn_statement_format`, counts and codes only. The password is used for that read only
 * and is in no audit row, log line or answer.
 */
import { audit, formats } from '@nett/server';
import type { StatementUpload } from '@nett/server/formats/submit.ts';
import { httpPdfReader, PdfReaderUnavailableError } from '@nett/server/platform/statement-files-client.ts';
import { guessStatementMime } from '@nett/mcp/tools.ts';
import { parseWith } from './errors.ts';
import { own } from './routes.ts';
import type { Call, OwnEnv, Route } from './routes.ts';
import { STATEMENT_FILES_CAPABILITY, statementUploadBody } from './schemas.ts';
import { fileBytes } from './uploads.ts';

interface UploadInput {
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
  accountId?: string;
  password?: string;
  learn?: { relearn?: boolean; dateOrder?: 'day_first' | 'month_first'; cardOwed?: boolean };
}

function parse(call: Call): UploadInput {
  const body = parseWith(statementUploadBody, call.body);
  return {
    fileName: body.fileName,
    bytes: fileBytes(body.contentBase64),
    mimeType: body.mimeType ?? guessStatementMime(body.fileName),
    ...(body.accountId === undefined ? {} : { accountId: body.accountId }),
    ...(body.password === undefined ? {} : { password: body.password }),
    ...(body.learn === undefined ? {} : { learn: body.learn }),
  };
}

async function submit(env: OwnEnv, input: UploadInput): Promise<StatementUpload> {
  try {
    return await submitWith(env, input);
  } catch (error) {
    // The PDF function out of reach: nothing was stored, but the attempt leaves a row, as a
    // write's failure does (the import's own failures are audited inside it).
    if (error instanceof PdfReaderUnavailableError) {
      await audit(env.sql, env.actor, {
        action: 'app.import_statement',
        outcome: 'error',
        detail: { error: 'unavailable' },
      });
    }
    throw error;
  }
}

async function submitWith(env: OwnEnv, input: UploadInput): Promise<StatementUpload> {
  const { actor, now, services } = env;
  const seams = services.statementSeams;
  return formats.submitStatement(env.sql, actor, services.ai ?? null, {
    input: { ...input, via: 'web', now },
    deps: {
      readPdf: services.readPdf ?? httpPdfReader(null),
      interactive: true,
      importAudit: {
        action: 'app.import_statement',
        now,
        target: (result) =>
          result.importId === null ? undefined : { type: 'statement_import', id: result.importId },
      },
      learn: {
        caller: { actor, audit: { action: 'app.learn_statement_format' } },
        ...(seams?.learn === undefined ? {} : { deps: seams.learn }),
      },
      ...(seams?.offer === undefined ? {} : { offer: seams.offer }),
      ...(seams?.on === undefined ? {} : { on: seams.on }),
    },
  });
}

export const STATEMENT_FILE_ROUTES: readonly Route[] = [
  own({
    method: 'POST',
    pattern: '/v1/imports',
    capability: STATEMENT_FILES_CAPABILITY,
    body: 'file',
    action: 'app.import_statement',
    parse,
    run: submit,
  }),
];
