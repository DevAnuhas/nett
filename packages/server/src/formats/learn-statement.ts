// oxlint-disable import/max-dependencies -- the learn flow ties the gate, the call, the template and the import together
/**
 * Learning a statement layout (docs/learned-formats.md §8.1, D-131). Like Explain (D-122) no
 * transaction stays open across the model call:
 *
 *   0. the switch: off means no read, no request, no call (`ai_unavailable` off);
 *   1. a short transaction: the account, the file, a plug-in or saved template that already reads it
 *      (then it is imported as usual and nothing is sent), the gate, the rate (which reserves the
 *      call's `ai_calls` row) and the spend reservation; then the masked request;
 *   2. the call, under its timeout, with no connection held;
 *   3. a short transaction settling the call (its spend, and the cap's latch);
 *   4. code resolves the answer, infers the date formats and reads the whole real file with the
 *      template, then validates it (core formats/*);
 *   5. one transaction: the template saved, then the import (it passed) or the hold with the exact
 *      row and difference (it failed; the template is kept `rejected`).
 *
 * Exactly one audit row per call under the caller's action, with counts and codes, never content.
 * Never wrap this in `audited(...)`: a retry would call OpenAI again.
 */
import { completeAndApply, locateHeader } from '@nett/core/formats/apply.ts';
import type { ApplyResult } from '@nett/core/formats/apply.ts';
import type { FormatFailure } from '@nett/core/formats/checks.ts';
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
import { aiUnavailable, aiUnavailableReason, NettError } from '../errors.ts';
import { reserveLiveBudget } from '../ai/budget.ts';
import { categoryOwnerName } from '../ai/category-subject.ts';
import { callAi, settleCall } from '../ai/explain-calls.ts';
import type { CallResult } from '../ai/explain-calls.ts';
import { checkAiGate, requireAiGate } from '../ai/gate.ts';
import { assertFileSize, storeOriginal } from '../engine/import-store.ts';
import { detectStatement } from '../engine/parsers.ts';
import { currencyOf, loadPlaces, loadProfile, STATEMENT_KINDS } from '../engine/places.ts';
import { failedImport, heldByCheck, learnedFormat } from '../engine/import-reading.ts';
import { importStatement } from '../imports.ts';
import { FORMAT_SETTINGS, formatLearningOn } from './config.ts';
import type { FormatSettings } from './config.ts';
import { statementLayoutRequest } from './payload.ts';
import { reserveFormatCall } from './rate.ts';
import { readLearnedStatement } from './statements.ts';
import { activeStatementTemplates, retireLayout, saveTemplate } from './templates.ts';

/** The institution a template of an account with no bank recorded is filed under. */
export const LEARNED_BANK = 'learned';

export type LearnAuditAction = 'web.learn_statement_format';

export interface FormatCaller {
  actor: Actor;
  audit: { action: LearnAuditAction };
}

export interface LearnStatementInput {
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
  /** The account the person says the statement is for: its bank names the template. */
  accountId: string;
  via: ImportStatementInput['via'];
  /** Learn again: retire the active template of this layout first (its file failed a check). */
  relearn?: boolean;
  now: Date;
}

/** What learning needs from outside the use-case: real in production, doubles in tests. */
export interface LearnDeps {
  /** The switch tied to the disclosure (config.ts). */
  on: () => boolean;
  gate: (ctx: Ctx, ports: AiPorts | null) => Promise<AiPorts>;
  reserveBudget: typeof reserveLiveBudget;
  settings: FormatSettings;
  clock: () => number;
}

export const LEARN_DEPS: LearnDeps = {
  on: () => formatLearningOn(),
  gate: async (ctx, ports) => requireAiGate(ctx, ports),
  reserveBudget: reserveLiveBudget,
  settings: FORMAT_SETTINGS,
  clock: () => Date.now(),
};

interface Account {
  id: string;
  bankCode: string;
  currency: string;
}

type Prepared =
  | { kind: 'imported'; result: ImportResult }
  | {
      kind: 'call';
      port: FormatModelPort;
      callId: string;
      request: StatementLayoutRequest;
      sample: StatementSample;
      table: StatementTable;
      account: Account;
      today: string;
    };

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
  if (!STATEMENT_KINDS.has(place.kind) || place.archived) {
    throw new NettError('invalid_input', 'statements import into a bank or card account');
  }
  return { id: place.id, bankCode: place.bankCode ?? LEARNED_BANK, currency: currencyOf(place) };
}

/** True when a plug-in or one of the person's saved templates already reads the file. */
async function alreadyRead(
  ctx: Ctx,
  input: { fileName: string; bytes: Uint8Array; accountId?: string },
): Promise<boolean> {
  if (detectStatement(input.fileName, input.bytes) !== null) return true;
  const [places, profile] = await Promise.all([loadPlaces(ctx), loadProfile(ctx)]);
  const file = {
    bytes: input.bytes,
    ...(input.accountId === undefined ? {} : { accountId: input.accountId }),
  };
  const read = await readLearnedStatement(ctx, file, { places, profile });
  return read !== null;
}

/** What the web offers for a file nothing reads yet: the accounts a statement can be for. */
export interface LearnOffer {
  accounts: { id: string; name: string }[];
}

/** The offer's seams: the switch and whether the gate would let this person's call through. */
export interface OfferSeams {
  on: () => boolean;
  gateOpen: (ctx: Ctx, ports: AiPorts) => Promise<boolean>;
}

export const OFFER_SEAMS: OfferSeams = {
  on: () => formatLearningOn(),
  gateOpen: async (ctx, ports) => {
    const gate = await checkAiGate(ctx, ports);
    return gate.enabled;
  },
};

/**
 * Whether to offer learning this file's layout (read-only): only while learning is on and the gate
 * would let this person's call through, for a file that opens as a table and that no plug-in or
 * saved template reads. Null otherwise, and then the upload imports as it always has.
 */
export async function learnOffer(
  ctx: Ctx,
  ports: AiPorts | null,
  file: { fileName: string; bytes: Uint8Array },
  seams: OfferSeams = OFFER_SEAMS,
): Promise<LearnOffer | null> {
  if (!seams.on() || ports?.formats === undefined) return null;
  if (!(await seams.gateOpen(ctx, ports))) return null;
  const table = await readStatementTable(file.bytes);
  if (!table.ok || statementSample(table.table) === null || (await alreadyRead(ctx, file))) return null;
  const places = await loadPlaces(ctx);
  const accounts = [...places.byId.values()]
    .filter((p) => STATEMENT_KINDS.has(p.kind) && !p.archived)
    .map((p) => ({ id: p.id, name: p.name }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  return { accounts };
}

async function reserve(ctx: Ctx, deps: LearnDeps): Promise<string> {
  const callId = await reserveFormatCall(ctx);
  const refusal = await deps.reserveBudget(ctx, callId);
  // Throwing rolls the reservation back with this transaction: a refused call leaves no row.
  if (refusal === 'off' || refusal === 'cap') throw aiUnavailable(refusal);
  return callId;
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
  const table = await readStatementTable(input.bytes);
  if (!table.ok) throw new NettError('invalid_input', 'Nett can’t open this file as a table.');
  if (input.relearn === true) await retireMatching(ctx, table.table);
  if (await alreadyRead(ctx, input)) {
    return { kind: 'imported', result: await importStatement(ctx, importInput(input)) };
  }
  const sample = statementSample(table.table);
  if (sample === null) throw new NettError('invalid_input', 'This file is empty.');
  const live = await deps.gate(ctx, ports);
  if (live.formats === undefined) throw aiUnavailable('off');
  const callId = await reserve(ctx, deps);
  const request = statementLayoutRequest(sample, await categoryOwnerName(ctx));
  const profile = await loadProfile(ctx);
  return {
    kind: 'call',
    port: live.formats,
    callId,
    request,
    sample,
    table: table.table,
    account,
    today: dateInZone(ctx.now, profile.timeZone),
  };
}

/** Learn again: retire every active template whose header this file has, so it is learned afresh. */
async function retireMatching(ctx: Ctx, table: StatementTable): Promise<void> {
  const active = await activeStatementTemplates(ctx);
  const matching = active.filter((row) => locateHeader(row.template.header, table) !== null);
  await Promise.all(matching.map(async (row) => retireLayout(ctx, row.template)));
}

type Outcome =
  | { kind: 'passed'; template: StatementTemplate }
  | {
      kind: 'failed';
      template: StatementTemplate | TemplateDraft | null;
      failure: FormatFailure;
      read: ApplyResult | null;
    }
  | { kind: 'unlearnable'; detail: string };

/** Step 4: the answer, checked against the sample and then on the whole real file. */
function judge(answer: StatementLayoutOutput, prepared: Extract<Prepared, { kind: 'call' }>): Outcome {
  const resolved = resolveStatementTemplate(answer, prepared.sample, prepared.table);
  if (!resolved.ok) return { kind: 'unlearnable', detail: `${resolved.failure}: ${resolved.detail}` };
  const { template, result } = completeAndApply(resolved.draft, prepared.table, resolved.headerAt, {
    bankCode: prepared.account.bankCode,
    accountCurrency: prepared.account.currency,
  });
  if (!result.ok) {
    if (result.reason === 'no_match') {
      return { kind: 'unlearnable', detail: 'the template does not find its header' };
    }
    return { kind: 'failed', template: template ?? resolved.draft, failure: result.failure, read: null };
  }
  const failure = validateLearnedStatement(result.statement, result.facts, { today: prepared.today });
  if (template === null) return { kind: 'unlearnable', detail: 'no template' };
  return failure === null
    ? { kind: 'passed', template }
    : { kind: 'failed', template, failure, read: result };
}

const UNLEARNABLE =
  'Nett couldn’t work out this file’s layout. Add its payments by hand, or try an export with balances.';

/** Step 5, one transaction: the template, then the import or the hold. */
async function write(
  ctx: Ctx,
  outcome: Outcome,
  job: { input: LearnStatementInput; prepared: Extract<Prepared, { kind: 'call' }> },
): Promise<ImportResult> {
  const { input, prepared } = job;
  const { account, callId } = prepared;
  if (outcome.kind === 'passed') {
    await saveTemplate(ctx, {
      template: outcome.template,
      bankCode: account.bankCode,
      accountId: account.id,
      callId,
      failure: null,
    });
    return importStatement(ctx, importInput(input));
  }
  const { originalId, duplicateOf } = await storeOriginal(
    ctx,
    importInput(input),
    await sha256Hex(input.bytes),
  );
  if (duplicateOf !== null) return importStatement(ctx, importInput(input));
  if (outcome.kind === 'unlearnable') {
    return failedImport(ctx, originalId, { bankCode: account.bankCode, message: UNLEARNABLE });
  }
  if (outcome.template !== null) {
    await saveTemplate(ctx, {
      template: outcome.template,
      bankCode: account.bankCode,
      accountId: account.id,
      callId,
      failure: outcome.failure.check,
    });
  }
  const statement = outcome.read?.ok === true ? outcome.read.statement : null;
  const format = learnedFormat({ container: prepared.table.container, schema: 1 });
  return heldByCheck(
    ctx,
    originalId,
    { bankCode: account.bankCode, format, failure: outcome.failure, statement },
    account.currency,
  );
}

function errorDetail(error: unknown): Record<string, unknown> {
  if (!(error instanceof NettError)) return { error: 'internal' };
  const reason = aiUnavailableReason(error);
  return { error: error.code, ...(reason === null ? {} : { reason }) };
}

function resultDetail(result: ImportResult, called: boolean): Record<string, unknown> {
  const check = result.heldReason?.kind === 'format_check_failed' ? result.heldReason.check : null;
  return { status: result.status, called, ...(check === null ? {} : { check }) };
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
    const call: CallResult<StatementLayoutOutput> = await callAi(
      async (signal) => prepared.port.learnStatementLayout(prepared.request, signal),
      { startedAt: input.now, timeoutMs: deps.settings.modelTimeoutMs, clock: deps.clock },
    );
    await withUser(sql, actor, async (ctx) => settleCall(ctx, prepared.callId, call), now);
    if (!call.ok) throw call.error;
    const outcome = judge(call.answer.value, prepared);
    const result = await withUser(sql, actor, async (ctx) => write(ctx, outcome, { input, prepared }), now);
    await audit(sql, actor, { action, outcome: 'ok', ...target(result), detail: resultDetail(result, true) });
    return result;
  } catch (error) {
    await audit(sql, actor, {
      action,
      outcome: isRefusal(error) ? 'denied' : 'error',
      detail: errorDetail(error),
    }).catch(() => null);
    throw error;
  }
}

function target(result: ImportResult): { targetType?: string; targetId?: string } {
  return result.importId === null ? {} : { targetType: 'statement_import', targetId: result.importId };
}
