/**
 * Reading an uploaded statement file before anything is written (docs/learned-formats.md §2.5,
 * §7.1–§7.3, §8.3, D-135). A PDF is opened only when the person has a saved PDF layout or learning
 * is on; otherwise it goes on to the import exactly as today. It is read outside any transaction
 * (it is CPU work, and a hostile file must not hold a connection), through a reader the adapter
 * gives: in-process on the web, the PDF function from Deno. A locked PDF comes back asking for its
 * password, with nothing stored; a password is used for this read only and kept nowhere.
 */
import type { PdfFailure } from '@nett/core/formats/pdf.ts';
import { isPdf } from '@nett/core/formats/table.ts';
import type { StatementTable, TableResult } from '@nett/core/formats/table.ts';
import type { Actor, Sql } from '../db.ts';
import { withUser } from '../db.ts';
import { formatLearningOn } from './config.ts';
import { hasPdfLayout } from './templates.ts';

/** Reads a PDF as a table: `readStatementTable` in-process, or the PDF function from Deno. */
export type PdfReader = (bytes: Uint8Array, opts: { password?: string }) => Promise<TableResult>;

export type UploadRead =
  /** Not a PDF, or a PDF Nett may not open: the import goes on exactly as today. */
  | { kind: 'as_today' }
  | { kind: 'table'; table: StatementTable }
  /** Stored as a failed import, with these words. */
  | { kind: 'refused'; message: string }
  | { kind: 'needs_password'; wrong: boolean; message: string };

/** The words for a PDF Nett can't read (§7.1–§7.3). */
export const PDF_WORDS: Readonly<Record<PdfFailure, string>> = {
  locked:
    'This PDF is locked with a password. Enter it to import the statement. Nett uses it once to open this file and doesn’t keep it.',
  wrong_password: 'That password didn’t open this PDF.',
  too_many_pages: 'This PDF has more than 25 pages. Download one month at a time.',
  picture: 'Nett couldn’t open this PDF.',
  unreadable:
    'Nett couldn’t read this PDF. Download it from your bank again, or import a CSV or XLSX export.',
  scan: 'Nett can’t read scanned PDFs yet. Import the PDF your bank sent, or a CSV or XLSX export.',
  mixed: 'Some pages of this PDF are pictures and some are text, so Nett can’t read it.',
  hidden_text: 'This PDF has hidden text, so Nett can’t read it.',
  no_text: 'This PDF has no text Nett can read. Import the PDF your bank sent, or a CSV or XLSX export.',
  blank_page: 'This PDF has an empty page between its pages, so Nett can’t read it.',
};

/** What MCP says about a locked PDF: an agent never takes the person's password (§7.3). */
export const LOCKED_FOR_AGENTS =
  'This PDF is locked with a password. Import it in Nett on the web or the iPhone.';

/**
 * Whether this upload is a PDF Nett may open (§2.5): only with learning on or a saved PDF layout.
 * One short read-only transaction.
 */
async function mayOpenPdf(sql: Sql, actor: Actor, now: Date, on: () => boolean): Promise<boolean> {
  if (on()) return true;
  return withUser(sql, actor, async (ctx) => hasPdfLayout(ctx), { readOnly: true, now });
}

/** Reads the upload when it is a PDF Nett may open; see the module comment. Never stores anything. */
export async function readUpload(
  sql: Sql,
  actor: Actor,
  file: { bytes: Uint8Array; password?: string; now: Date },
  deps: { readPdf: PdfReader; on?: () => boolean; acceptsPassword: boolean },
): Promise<UploadRead> {
  if (!isPdf(file.bytes)) return { kind: 'as_today' };
  const open = await mayOpenPdf(sql, actor, file.now, deps.on ?? (() => formatLearningOn()));
  if (!open) return { kind: 'as_today' };
  const password = deps.acceptsPassword ? file.password : undefined;
  const read = await deps.readPdf(file.bytes, password === undefined ? {} : { password });
  if (read.ok) return { kind: 'table', table: read.table };
  if (read.error !== 'pdf') return { kind: 'refused', message: PDF_WORDS.unreadable };
  if (read.failure === 'locked' || read.failure === 'wrong_password') {
    if (!deps.acceptsPassword) return { kind: 'refused', message: LOCKED_FOR_AGENTS };
    return {
      kind: 'needs_password',
      wrong: read.failure === 'wrong_password',
      message: PDF_WORDS[read.failure],
    };
  }
  return { kind: 'refused', message: PDF_WORDS[read.failure] };
}
