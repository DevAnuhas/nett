/** Storing statement originals and import rows (insert-only tables, ARCHITECTURE.md §3.5). */
import { dateInZone } from '@nett/core/ledger/dates.ts';
import type { ParsedStatement } from '@nett/core/types.ts';
import type { Ctx } from '../db.ts';
import { maybeOne, one } from '../db.ts';
import type { HeldReason, ImportResult, ImportStatementInput } from '../contracts.ts';
import { NettError } from '../errors.ts';
import { IMPORT_COLUMNS, loadImportRow, resultFromRow } from './import-result.ts';
import type { ImportDbRow } from './import-result.ts';
import { loadProfile } from './places.ts';
import { isUuid, jsonValue } from './rows.ts';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export function assertFileSize(bytes: Uint8Array): void {
  if (bytes.byteLength === 0) throw new NettError('invalid_input', 'the file is empty');
  if (bytes.byteLength > MAX_FILE_BYTES) {
    throw new NettError('invalid_input', 'the file is larger than 10 MB');
  }
}

export interface ImportRowValues {
  originalId: string;
  accountId: string | null;
  bankCode: string;
  format: string;
  statement: ParsedStatement | null;
  status: ImportResult['status'];
  selfCheck: unknown;
  ledgerClosing: number | null;
  difference: number | null;
  heldReason: HeldReason | null;
  summary: unknown;
}

export async function insertImport(
  ctx: Ctx,
  v: ImportRowValues,
  id: string = crypto.randomUUID(),
): Promise<string> {
  const st = v.statement;
  await ctx.tx`
    insert into nett.statement_imports (id, original_id, account_id, bank_code, format, currency, period_start, period_end,
      opening_minor, closing_minor, row_count, status, self_check, ledger_closing_minor, difference_minor, held_reason, summary)
    values (${id}, ${v.originalId}, ${v.accountId}, ${v.bankCode}, ${v.format}, ${st?.currency ?? null},
      ${st?.periodStart ?? null}, ${st?.periodEnd ?? null}, ${st?.opening ?? null}, ${st?.closing ?? null},
      ${st?.rows.length ?? 0}, ${v.status}, ${ctx.tx.json(jsonValue(v.selfCheck ?? {}))},
      ${v.ledgerClosing}, ${v.difference}, ${v.heldReason === null ? null : ctx.tx.json(jsonValue(v.heldReason))},
      ${ctx.tx.json(jsonValue(v.summary ?? {}))})`;
  return id;
}

/** The import as people see it (loadImportRow); one just written is itself, as nothing came after it. */
export async function finish(ctx: Ctx, importId: string): Promise<ImportResult> {
  if (!isUuid(importId)) throw new NettError('not_found', 'import not found');
  const row = await loadImportRow(ctx, importId);
  if (!row) throw new NettError('not_found', 'import not found');
  return resultFromRow(row);
}

export async function setOriginalStatus(
  ctx: Ctx,
  originalId: string,
  status: 'parsed' | 'failed',
  parse: Record<string, unknown>,
): Promise<void> {
  await ctx.tx`update nett.originals set status = ${status}, parse = ${ctx.tx.json(jsonValue(parse))} where id = ${originalId}`;
}

function extensionOf(fileName: string, mimeType: string): string {
  const match = /\.(?<ext>[a-z0-9]{1,8})$/iu.exec(fileName)?.groups?.ext;
  if (match !== undefined) return match.toLowerCase();
  if (mimeType.includes('csv')) return 'csv';
  if (mimeType.includes('sheet')) return 'xlsx';
  return 'bin';
}

/** Stores the original (or reuses it when the same bytes were seen before without reconciling). */
export async function storeOriginal(
  ctx: Ctx,
  input: ImportStatementInput,
  fingerprint: string,
): Promise<{ originalId: string; duplicateOf: ImportDbRow | null }> {
  const existing = maybeOne(
    await ctx.tx<
      { id: string }[]
    >`select id from nett.originals where kind = 'statement' and fingerprint = ${fingerprint}`,
  );
  if (existing) {
    const rows = await ctx.tx.unsafe<ImportDbRow[]>(
      `select ${IMPORT_COLUMNS} from nett.statement_imports i left join nett.accounts a on a.id = i.account_id
       where i.original_id = $1 and i.status = 'reconciled' order by i.created_at desc limit 1`,
      [existing.id],
    );
    return { originalId: existing.id, duplicateOf: rows[0] ?? null };
  }
  const profile = await loadProfile(ctx);
  const year = dateInZone(ctx.now, profile.timeZone).slice(0, 4);
  const path = `${ctx.userId}/statements/${year}/${crypto.randomUUID()}.${extensionOf(input.fileName, input.mimeType)}`;
  await ctx.blobs.put(path, input.bytes, input.mimeType || 'application/octet-stream');
  const row = one(
    await ctx.tx<{ id: string }[]>`
      insert into nett.originals (kind, fingerprint, received_at, storage_path, file_name, mime_type, byte_size, via)
      values ('statement', ${fingerprint}, ${ctx.now}, ${path}, ${input.fileName.slice(0, 200)}, ${input.mimeType || null},
              ${input.bytes.byteLength}, ${input.via})
      returning id`,
  );
  return { originalId: row.id, duplicateOf: null };
}
