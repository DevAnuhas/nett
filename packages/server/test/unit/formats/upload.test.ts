/**
 * Reading an upload for an agent (docs/learned-formats.md §7.3): with `acceptsPassword: false` a
 * PDF is opened without the password the call carried, so a locked one is refused with words and
 * the password reaches no reader. Learning on stands for "may open a PDF", so no database is asked.
 */
import { describe, expect, it } from 'vitest';
import type { Sql } from '../../../src/db.ts';
import { LOCKED_FOR_AGENTS, readUpload } from '../../../src/formats/upload.ts';
import { OCTOBER, statementPdf } from '../../../../core/test/formats/support/statement-pdfs.ts';
import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';

const PASSWORD = 'Sample-Pass-2026';

function refuse(): never {
  throw new Error('no database in a unit test');
}

/** A database that refuses every use: these reads must not need one. */
function noDatabase(): Sql {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in that refuses every use
  return new Proxy(refuse, { get: refuse, apply: refuse }) as unknown as Sql;
}

describe('readUpload for an agent', () => {
  it('opens a locked PDF without the password it was sent, and refuses it with words', async () => {
    const seen: { password?: string }[] = [];
    const read = await readUpload(
      noDatabase(),
      { type: 'web', userId: crypto.randomUUID() },
      {
        bytes: statementPdf(OCTOBER, { encrypt: { method: 'rc4-128', userPassword: PASSWORD } }),
        password: PASSWORD,
        now: new Date('2026-12-09T10:00:00+05:30'),
      },
      {
        readPdf: async (bytes, opts) => {
          seen.push(opts);
          return readPdfStatementTable(bytes, opts);
        },
        on: () => true,
        acceptsPassword: false,
      },
    );
    expect(read).toStrictEqual({ kind: 'refused', message: LOCKED_FOR_AGENTS });
    expect(seen).toStrictEqual([{}]);
  });
});
