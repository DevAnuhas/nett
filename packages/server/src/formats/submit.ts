/**
 * One entry for a statement upload, on the web and in the app (docs/learned-formats.md §8.3, §8.4,
 * D-135): read the file once (formats/upload.ts), then learn its layout when the person asked,
 * offer to learn it while learning is on, nothing reads it and no account was chosen, else import
 * it. With the switch off and no saved PDF layout this is today's `importStatement`, file for
 * file. MCP calls it with
 * `interactive: false`: it never offers or learns, and refuses a locked PDF.
 */
import { LEARNING_SENT } from '@nett/core/ai-disclosure.ts';
import type { DateOrder } from '@nett/core/formats/dates.ts';
import type { StatementTable } from '@nett/core/formats/table.ts';
import type { ImportResult, ImportStatementInput } from '../contracts.ts';
import type { AiPorts } from '../contracts-ai-model.ts';
import type { Actor, AuditedCall, Sql } from '../db.ts';
import { audited, withUser } from '../db.ts';
import { importStatement } from '../imports.ts';
import { learnStatementFormat } from './learn-statement.ts';
import type { FormatCaller, LearnDeps } from './learn-statement.ts';
import { learnOffer, mayOffer, OFFER_SEAMS } from './offer.ts';
import type { LearnOffer, OfferSeams } from './offer.ts';
import { readUpload } from './upload.ts';
import type { PdfReader } from './upload.ts';

export type StatementUpload =
  | { kind: 'imported'; result: ImportResult }
  | { kind: 'needs_password'; wrong: boolean; message: string }
  /** `sent`: what learning sends, in the disclosure's own words (LEARNING_SENT), shown as they are. */
  | { kind: 'offer_learn'; offer: LearnOffer; sent: string[] };

export interface SubmitStatementInput {
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
  accountId?: string;
  via: ImportStatementInput['via'];
  /** A locked PDF's password, for this read only; kept nowhere. */
  password?: string;
  /** Learn this file's layout (the person chose to, from the offer), with their answers. */
  learn?: { relearn?: boolean; dateOrder?: DateOrder; cardOwed?: boolean };
  now: Date;
}

interface UploadDeps {
  readPdf: PdfReader;
  /** The import's audit (the adapter's action and detail), as `audited` takes it. */
  importAudit: AuditedCall<ImportResult>;
  on?: () => boolean;
}

/**
 * The web and the app: offers, learning and locked PDFs. MCP (`interactive: false`): none of them,
 * so it is given no learning to run.
 */
export type SubmitDeps =
  | (UploadDeps & {
      interactive: true;
      learn: { caller: FormatCaller; deps?: LearnDeps };
      offer?: OfferSeams;
      /** Told why an offer couldn't be made; the upload then imports as it always has. */
      onOfferError?: (error: unknown) => void;
    })
  | (UploadDeps & { interactive: false });

function importInput(input: SubmitStatementInput): ImportStatementInput {
  return {
    fileName: input.fileName,
    bytes: input.bytes,
    mimeType: input.mimeType,
    via: input.via,
    ...(input.accountId === undefined ? {} : { accountId: input.accountId }),
  };
}

async function offerFor(
  sql: Sql,
  actor: Actor,
  ports: AiPorts | null,
  job: {
    input: SubmitStatementInput;
    table: StatementTable | undefined;
    deps: Extract<SubmitDeps, { interactive: true }>;
  },
): Promise<LearnOffer | null> {
  const { input, table, deps } = job;
  const seams = deps.offer ?? OFFER_SEAMS;
  // Asked before a transaction is opened for it: with learning off, an upload opens only the import's.
  if (!mayOffer(ports, seams)) return null;
  try {
    return await withUser(
      sql,
      actor,
      async (ctx) =>
        learnOffer(
          ctx,
          ports,
          { fileName: input.fileName, bytes: input.bytes, ...(table === undefined ? {} : { table }) },
          seams,
        ),
      { readOnly: true, now: input.now },
    );
  } catch (error) {
    deps.onOfferError?.(error);
    return null;
  }
}

/** See the module comment. */
export async function submitStatement(
  sql: Sql,
  actor: Actor,
  ports: AiPorts | null,
  job: { input: SubmitStatementInput; deps: SubmitDeps },
): Promise<StatementUpload> {
  const { input, deps } = job;
  const upload = await readUpload(
    sql,
    actor,
    {
      bytes: input.bytes,
      now: input.now,
      ...(input.password === undefined ? {} : { password: input.password }),
    },
    {
      readPdf: deps.readPdf,
      acceptsPassword: deps.interactive,
      ...(deps.on === undefined ? {} : { on: deps.on }),
    },
  );
  if (upload.kind === 'needs_password') return upload;
  const table = upload.kind === 'table' ? upload.table : undefined;
  if (
    deps.interactive &&
    input.learn !== undefined &&
    input.accountId !== undefined &&
    upload.kind !== 'refused'
  ) {
    const result = await learnStatementFormat(sql, deps.learn.caller, ports, {
      input: {
        ...importInput(input),
        accountId: input.accountId,
        now: input.now,
        ...input.learn,
        ...(table === undefined ? {} : { table }),
      },
      ...(deps.learn.deps === undefined ? {} : { deps: deps.learn.deps }),
    });
    return { kind: 'imported', result };
  }
  // An offer comes only for an upload with no account chosen: choosing one (a file that names
  // none) imports into it. An offer that can't be made never blocks the import.
  if (deps.interactive && input.accountId === undefined && upload.kind !== 'refused') {
    const offer = await offerFor(sql, actor, ports, { input, table, deps });
    if (offer !== null) {
      return { kind: 'offer_learn', offer, sent: [LEARNING_SENT.statements, LEARNING_SENT.repeats] };
    }
  }
  const result = await audited(sql, actor, deps.importAudit, async (ctx) =>
    importStatement(ctx, importInput(input), {
      ...(table === undefined ? {} : { table }),
      ...(upload.kind === 'refused' ? { refusal: upload.message } : {}),
    }),
  );
  return { kind: 'imported', result };
}
