// oxlint-disable import/max-dependencies -- the learn flow ties the gate, the call, the template and the import together
/**
 * Learning a statement layout (docs/learned-formats.md §8.1, D-131). Like Explain (D-122) no
 * transaction stays open across the model call:
 *
 *   0. the switch: off means no read, no request, no call (`ai_unavailable` off);
 *   1. a short transaction: the account, the file read as a table once, a plug-in or a saved
 *      template that already reads it (then it is imported as usual and nothing is sent; one that
 *      reads it but fails a check is replaced only when the person asked to learn it again), the
 *      gate, the rate (which reserves the call's `ai_calls` row) and the spend reservation; then
 *      the masked request. The person's day-first or month-first answer for a layout refused only
 *      for its dates reuses that layout: no request at all;
 *   2. the call, under its timeout, with no connection held;
 *   3. a short transaction settling the call (its spend, and the cap's latch);
 *   4. code resolves the answer, decides which way the balances point from the account (never the
 *      model), infers the date formats, reads the whole real file with the template and validates
 *      it (core formats/*);
 *   5. one transaction: the template saved, then the import (it passed) or the hold with the exact
 *      row and difference (it failed; the refusal is kept for the record).
 *
 * Exactly one audit row per call under the caller's action, with counts and codes, never content.
 * Never wrap this in `audited(...)`: a retry would call OpenAI again.
 */
import { completeAndApply, locateHeader } from '@nett/core/formats/apply.ts';
import type { ApplyResult } from '@nett/core/formats/apply.ts';
import type { FormatFailure } from '@nett/core/formats/checks.ts';
import type { DateOrder } from '@nett/core/formats/dates.ts';
import type { StatementAccountKind } from '@nett/core/formats/orientation.ts';
import { readStatementTable } from '@nett/core/formats/read.ts';
import { statementSample } from '@nett/core/formats/sample.ts';
import type { StatementSample } from '@nett/core/formats/sample.ts';
import { resolveStatementTemplate } from '@nett/core/formats/statement-template.ts';
import type {
  StatementLayoutOutput,
  StatementTemplate,
  TemplateDraft,
} from '@nett/core/formats/statement-template.ts';
import type { StatementTable } from '@nett/core/formats/table.ts';
import { validateLearnedStatement } from '@nett/core/formats/validate.ts';
import { dateInZone } from '@nett/core/ledger/dates.ts';
import { sha256Hex } from '@nett/core/reconcile/index.ts';
import type { ImportResult, ImportStatementInput } from '../contracts.ts';
import type { AiPorts } from '../contracts-ai-model.ts';
import type { FormatModelPort, StatementLayoutRequest } from '../contracts-formats.ts';
import type { Actor, Ctx, Sql } from '../db.ts';
import { audit, isRefusal, withUser } from '../db.ts';
import { aiUnavailable, NettError } from '../errors.ts';
import { categoryOwnerName } from '../ai/category-subject.ts';
import { callAi, settleCall } from '../ai/explain-calls.ts';
import type { CallResult } from '../ai/explain-calls.ts';
import { failedImport, heldByCheck, learnedFormat } from '../engine/import-reading.ts';
import { assertFileSize, storeOriginal } from '../engine/import-store.ts';
import { detectStatement } from '../engine/parsers.ts';
import { currencyOf, loadPlaces, loadProfile } from '../engine/places.ts';
import { importStatement } from '../imports.ts';
import { LEARN_DEPS, learnErrorDetail, reserveLearning } from './learn-common.ts';
import type { LearnDeps } from './learn-common.ts';
import { statementLayoutRequest } from './payload.ts';
import { LEARNED_BANK, readLearnedStatement } from './statements.ts';
import {
  activeStatementTemplates,
  pendingDraft,
  retireLayout,
  saveActive,
  saveRejected,
  stripAnswered,
  stripExpired,
} from './templates.ts';

export { LEARN_DEPS } from './learn-common.ts';
export type { LearnDeps } from './learn-common.ts';
export { LEARNED_BANK } from './statements.ts';

export type LearnAuditAction = 'web.learn_statement_format';

export interface FormatCaller {
  actor: Actor;
  audit: { action: LearnAuditAction };
}

export interface LearnStatementInput {
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
  /** The account the person says the statement is for: its kind anchors the balances, its bank names the template. */
  accountId: string;
  via: ImportStatementInput['via'];
  /** Learn again: retire the saved layout this file matches (it fails a check) and learn it afresh. */
  relearn?: boolean;
  /** The person's answer for dates that read two ways. */
  dateOrder?: DateOrder;
  /** The person's answer to "Is this what you owe on this card?" (check card_direction). */
  cardOwed?: boolean;
  /** The file already read as a table (a PDF, read outside any transaction, formats/upload.ts). */
  table?: StatementTable;
  now: Date;
}

/** What the person answered for this file, applied to the layout it was learned as. */
interface LearnAnswers {
  dateOrder?: DateOrder;
  cardOwed?: boolean;
}

function answersOf(input: LearnStatementInput): LearnAnswers {
  return {
    ...(input.dateOrder === undefined ? {} : { dateOrder: input.dateOrder }),
    ...(input.cardOwed === undefined ? {} : { cardOwed: input.cardOwed }),
  };
}

interface Account {
  id: string;
  kind: StatementAccountKind;
  bankCode: string;
  currency: string;
}

interface Learning {
  callId: string | null;
  /** The kept layout an answer reuses (stripped once used), or null for a fresh call. */
  draftId: string | null;
  table: StatementTable;
  account: Account;
  today: string;
}

type Prepared =
  | { kind: 'imported'; result: ImportResult }
  | (Learning & {
      kind: 'call';
      callId: string;
      port: FormatModelPort;
      request: StatementLayoutRequest;
      sample: StatementSample;
    })
  | (Learning & { kind: 'reuse'; draft: TemplateDraft });

function importInput(input: LearnStatementInput): ImportStatementInput {
  return {
    fileName: input.fileName,
    bytes: input.bytes,
    mimeType: input.mimeType,
    accountId: input.accountId,
    via: input.via,
  };
}

async function accountOf(ctx: Ctx, accountId: string): Promise<Account> {
  const places = await loadPlaces(ctx);
  const place = places.get(accountId);
  if ((place.kind !== 'bank' && place.kind !== 'credit_card') || place.archived) {
    throw new NettError('invalid_input', 'statements import into a bank or card account');
  }
  return {
    id: place.id,
    kind: place.kind,
    bankCode: place.bankCode ?? LEARNED_BANK,
    currency: currencyOf(place),
  };
}

/**
 * What already reads the file: a plug-in, or a saved layout (cleanly, or failing a check). A
 * failing layout is learned again only when the person asked; otherwise it holds the import.
 */
async function reading(
  ctx: Ctx,
  input: LearnStatementInput,
  table: StatementTable,
): Promise<'plugin' | 'read' | 'failed' | null> {
  if (detectStatement(input.fileName, input.bytes) !== null) return 'plugin';
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const read = await readLearnedStatement(ctx, { table, accountId: input.accountId }, { places, profile });
  return read === null ? null : read.kind;
}

/**
 * Learn again: retire every active template this file matches (the same file type and separator,
 * and its header), so it is learned afresh. An XLSX layout with the same headings as a CSV stays.
 */
async function retireMatching(ctx: Ctx, table: StatementTable): Promise<void> {
  const active = await activeStatementTemplates(ctx);
  const matching = active.filter(
    (row) =>
      row.template.container === table.container &&
      row.template.delimiter === table.delimiter &&
      locateHeader(row.template.header, table) !== null,
  );
  await Promise.all(matching.map(async (row) => retireLayout(ctx, row.template)));
}

/** Step 1, one short transaction. */
async function prepare(
  ctx: Ctx,
  ports: AiPorts | null,
  job: { input: LearnStatementInput; deps: LearnDeps },
): Promise<Prepared> {
  const { input, deps } = job;
  assertFileSize(input.bytes);
  const account = await accountOf(ctx, input.accountId);
  // A PDF arrives already read (formats/upload.ts); a spreadsheet is read here.
  const read = input.table === undefined ? await readStatementTable(input.bytes) : null;
  const table = input.table ?? (read?.ok === true ? read.table : null);
  if (table === null) throw new NettError('invalid_input', 'Nett can’t open this file as a table.');
  if (input.relearn === true) await retireMatching(ctx, table);
  const already = await reading(ctx, input, table);
  if (already !== null) {
    return { kind: 'imported', result: await importStatement(ctx, importInput(input), { table }) };
  }
  await stripExpired(ctx);
  const profile = await loadProfile(ctx);
  const base = { table, account, today: dateInZone(ctx.now, profile.timeZone) };
  if (input.dateOrder !== undefined || input.cardOwed !== undefined) {
    const kept = await pendingDraft(ctx, table);
    if (kept !== null) {
      return { ...base, kind: 'reuse', draft: kept.draft, callId: kept.callId, draftId: kept.id };
    }
  }
  const sample = statementSample(table);
  if (sample === null) throw new NettError('invalid_input', 'This file is empty.');
  const live = await deps.gate(ctx, ports);
  if (live.formats === undefined) throw aiUnavailable('off');
  const callId = await reserveLearning(ctx, deps);
  const request = statementLayoutRequest(sample, await categoryOwnerName(ctx));
  return { ...base, kind: 'call', port: live.formats, callId, draftId: null, request, sample };
}

type Outcome =
  | { kind: 'passed'; template: StatementTemplate }
  | { kind: 'failed'; draft: TemplateDraft; failure: FormatFailure; read: ApplyResult | null }
  | { kind: 'unlearnable'; detail: string };

/** Step 4: a layout (the model's resolved answer, or a reused one) applied to the whole real file. */
function judge(
  layout: { draft: TemplateDraft; headerAt: { sheet: number; row: number } },
  learning: Learning,
  answers: LearnAnswers,
): Outcome {
  const { template, result } = completeAndApply(layout.draft, learning.table, layout.headerAt, {
    bankCode: learning.account.bankCode,
    accountCurrency: learning.account.currency,
    accountKind: learning.account.kind,
    ...answers,
  });
  if (!result.ok) {
    if (result.reason === 'no_match') {
      return { kind: 'unlearnable', detail: 'the template does not find its header' };
    }
    return { kind: 'failed', draft: layout.draft, failure: result.failure, read: null };
  }
  if (template === null) return { kind: 'unlearnable', detail: 'no template' };
  const failure = validateLearnedStatement(result.statement, result.facts, { today: learning.today });
  return failure === null
    ? { kind: 'passed', template }
    : { kind: 'failed', draft: layout.draft, failure, read: result };
}

function judgeAnswer(
  answer: StatementLayoutOutput,
  prepared: Extract<Prepared, { kind: 'call' }>,
  answers: LearnAnswers,
): Outcome {
  // The answer's labels are checked against the rows the model was sent (name words removed).
  const sent = { ...prepared.sample, rows: prepared.request.rows };
  const resolved = resolveStatementTemplate(answer, sent, prepared.table);
  if (!resolved.ok) return { kind: 'unlearnable', detail: `${resolved.failure}: ${resolved.detail}` };
  return judge(resolved, prepared, answers);
}

function judgeReuse(prepared: Extract<Prepared, { kind: 'reuse' }>, answers: LearnAnswers): Outcome {
  const headerAt = locateHeader(prepared.draft.header, prepared.table);
  if (headerAt === null) return { kind: 'unlearnable', detail: 'the kept layout does not find its header' };
  return judge({ draft: prepared.draft, headerAt }, prepared, answers);
}

const UNLEARNABLE =
  'Nett couldn’t work out this file’s layout. Add its payments by hand, or try an export with balances.';

/** Step 5, one transaction: the template, then the import or the hold. */
async function write(
  ctx: Ctx,
  outcome: Outcome,
  job: { input: LearnStatementInput; learning: Learning },
): Promise<ImportResult> {
  const { input, learning } = job;
  const { account, callId, table } = learning;
  // The kept layout was answered: whatever comes of it, it is never needed again.
  if (learning.draftId !== null) await stripAnswered(ctx, learning.draftId);
  if (outcome.kind === 'passed') {
    if (callId === null) throw new Error('a learned template must come from a call');
    await saveActive(ctx, {
      template: outcome.template,
      bankCode: account.bankCode,
      accountId: account.id,
      callId,
    });
    return importStatement(ctx, importInput(input), { table });
  }
  const { originalId, duplicateOf } = await storeOriginal(
    ctx,
    importInput(input),
    await sha256Hex(input.bytes),
  );
  if (duplicateOf !== null) return importStatement(ctx, importInput(input), { table });
  if (outcome.kind === 'unlearnable') {
    return failedImport(ctx, originalId, { bankCode: account.bankCode, message: UNLEARNABLE });
  }
  if (callId !== null) {
    await saveRejected(ctx, {
      draft: outcome.draft,
      failure: outcome.failure.check,
      bankCode: account.bankCode,
      accountId: account.id,
      callId,
    });
  }
  const statement = outcome.read?.ok === true ? outcome.read.statement : null;
  const format = learnedFormat({ container: table.container, schema: outcome.draft.schema });
  return heldByCheck(
    ctx,
    originalId,
    { bankCode: account.bankCode, format, failure: outcome.failure, statement },
    account.currency,
  );
}

function resultDetail(result: ImportResult, called: boolean): Record<string, unknown> {
  const check = result.heldReason?.kind === 'format_check_failed' ? result.heldReason.check : null;
  return { status: result.status, called, ...(check === null ? {} : { check }) };
}

function target(result: ImportResult): { targetType?: string; targetId?: string } {
  return result.importId === null ? {} : { targetType: 'statement_import', targetId: result.importId };
}

/** Steps 2 to 4: the call and its settlement (or the reused layout), then code's judgement. */
async function decide(
  sql: Sql,
  actor: Actor,
  job: { prepared: Exclude<Prepared, { kind: 'imported' }>; input: LearnStatementInput; deps: LearnDeps },
): Promise<Outcome> {
  const { prepared, input, deps } = job;
  if (prepared.kind === 'reuse') return judgeReuse(prepared, answersOf(input));
  const call: CallResult<StatementLayoutOutput> = await callAi(
    async (signal) => prepared.port.learnStatementLayout(prepared.request, signal),
    { startedAt: input.now, timeoutMs: deps.settings.modelTimeoutMs, clock: deps.clock },
  );
  await withUser(sql, actor, async (ctx) => settleCall(ctx, prepared.callId, call), { now: input.now });
  if (!call.ok) throw call.error;
  return judgeAnswer(call.answer.value, prepared, answersOf(input));
}

/** Learns the file's layout and imports it, or holds it with the mismatch. See the module comment. */
export async function learnStatementFormat(
  sql: Sql,
  caller: FormatCaller,
  ports: AiPorts | null,
  job: { input: LearnStatementInput; deps?: LearnDeps },
): Promise<ImportResult> {
  const { input } = job;
  const deps = job.deps ?? LEARN_DEPS;
  const { actor } = caller;
  const { action } = caller.audit;
  try {
    if (!deps.on()) throw aiUnavailable('off');
    const now = { now: input.now };
    const prepared = await withUser(sql, actor, async (ctx) => prepare(ctx, ports, { input, deps }), now);
    if (prepared.kind === 'imported') {
      const { result } = prepared;
      await audit(sql, actor, {
        action,
        outcome: 'ok',
        ...target(result),
        detail: resultDetail(result, false),
      });
      return result;
    }
    const outcome = await decide(sql, actor, { prepared, input, deps });
    const result = await withUser(
      sql,
      actor,
      async (ctx) => write(ctx, outcome, { input, learning: prepared }),
      now,
    );
    await audit(sql, actor, {
      action,
      outcome: 'ok',
      ...target(result),
      detail: resultDetail(result, prepared.kind === 'call'),
    });
    return result;
  } catch (error) {
    await audit(sql, actor, {
      action,
      outcome: isRefusal(error) ? 'denied' : 'error',
      detail: learnErrorDetail(error),
    }).catch(() => null);
    throw error;
  }
}
