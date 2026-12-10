/**
 * `import_statement` for agents (docs/learned-formats.md §7.3, §8.4, D-135): the one upload entry
 * (`formats.submitStatement`) with `interactive: false`, so an agent never learns a layout, is never
 * offered to, and never takes a password: a locked PDF is refused with words. A PDF is read only
 * with a saved PDF layout (or learning on), by the PDF function and outside any transaction, so this
 * tool audits itself: the import's row as before, and a row for a file refused before it (base64 it
 * can't decode, or the PDF function out of reach), the code only.
 */
import { audit } from '@nett/server/db.ts';
import type { Actor, Sql } from '@nett/server/db.ts';
import { NettError } from '@nett/server/errors.ts';
import type { ImportResult } from '@nett/server/contracts.ts';
import type { StatementUpload, submitStatement } from '@nett/server/formats/submit.ts';
import type { PdfReader } from '@nett/server/formats/upload.ts';
import { PdfReaderUnavailableError } from '@nett/server/platform/statement-files-client.ts';
import { decodeBase64 } from './base64.ts';

/** Max decoded size of files sent through MCP (base64 is limited to 7,000,000 chars by the schema). */
export const MAX_FILE_BYTES = 5_250_000;

export const IMPORT_ACTION = 'mcp.import_statement';

export interface ImportCall {
  sql: Sql;
  actor: Actor;
  readPdf: PdfReader;
  now?: Date;
}

export interface ImportInput {
  fileName: string;
  contentBase64: string;
  mimeType: string;
  accountId?: string | undefined;
}

/** `formats.submitStatement`, injected so the call path can be tested without the engine. */
export type Submit = typeof submitStatement;

async function refused(call: ImportCall, code: string): Promise<void> {
  await audit(call.sql, call.actor, { action: IMPORT_ACTION, outcome: 'error', detail: { error: code } });
}

/** The import an agent's upload ended as; with `interactive: false` it can end as nothing else. */
function importedOnly(upload: StatementUpload): ImportResult {
  if (upload.kind !== 'imported') throw new Error(`an agent's upload ended as ${upload.kind}`);
  return upload.result;
}

/** The file's bytes; base64 it can't decode is refused, and audited by its code. */
async function bytesOf(call: ImportCall, contentBase64: string): Promise<Uint8Array> {
  try {
    return decodeBase64(contentBase64, MAX_FILE_BYTES);
  } catch (error) {
    await refused(call, error instanceof NettError ? error.code : 'invalid_input');
    throw error;
  }
}

export async function importForAgent(
  call: ImportCall,
  input: ImportInput,
  submit: Submit,
): Promise<ImportResult> {
  const bytes = await bytesOf(call, input.contentBase64);
  const now = call.now ?? new Date();
  try {
    const upload = await submit(call.sql, call.actor, null, {
      input: {
        fileName: input.fileName,
        bytes,
        mimeType: input.mimeType,
        via: 'mcp',
        now,
        ...(input.accountId === undefined ? {} : { accountId: input.accountId }),
      },
      deps: {
        readPdf: call.readPdf,
        interactive: false,
        importAudit: {
          action: IMPORT_ACTION,
          now,
          target: (result) =>
            result.importId === null ? undefined : { type: 'statement_import', id: result.importId },
        },
      },
    });
    return importedOnly(upload);
  } catch (error) {
    if (error instanceof PdfReaderUnavailableError) await refused(call, 'unavailable');
    throw error;
  }
}
