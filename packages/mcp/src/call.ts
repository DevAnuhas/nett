/**
 * The single path every MCP tool call takes (ARCHITECTURE.md §8.3, §9):
 *   unknown tool -> audited error · write tool with a read scope -> audited denied (never runs) ·
 *   invalid input -> audited error · otherwise audited('mcp.<tool>') with a read-only transaction
 *   for read tools. Results are JSON text plus structured content, every Money formatted.
 */
import { z } from 'zod';
import {
  NettError,
  aiUnavailableReason,
  audit,
  audited,
  billing,
  feedDuplicateDetail,
  isPermissionError,
  withUser,
} from '@nett/server';
import type { Actor, AiPorts, Sql } from '@nett/server';
import type { PdfReader } from '@nett/server/formats/upload.ts';
import {
  httpPdfReader,
  PDF_READER_UNAVAILABLE_WORDS,
  PdfReaderUnavailableError,
} from '@nett/server/platform/statement-files-client.ts';
import type { TokenScope } from '@nett/core/types.ts';
import { withFormattedMoney } from './format.ts';
import { TOOL_SCOPES } from './schemas.ts';
import { defaultUseCases, isToolName, preparedTool } from './tools.ts';
import type { ToolOutput, UseCases } from './tools.ts';

/** An authenticated agent: a personal access token or an OAuth client with a Nett grant. */
export class AgentPrincipal {
  readonly actor: Actor;
  readonly scope: TokenScope;
  constructor(actor: Actor & { type: 'agent_token' | 'oauth' }, scope: TokenScope) {
    this.actor = { ...actor, scope };
    this.scope = scope;
  }
}

export interface CallDeps {
  sql: Sql;
  useCases?: UseCases;
  /** Request clock for use-cases (tests inject it). */
  now?: () => Date;
  /** Public web app URL; adds `link` fields pointing into the app. */
  appUrl?: string | null;
  /**
   * The model for explain_question and answer_proposal (each runtime builds it from its
   * OPENAI_API_KEY). Absent or null: the AI gate answers `off`.
   */
  aiPorts?: AiPorts | null;
  /**
   * Reads a PDF for import_statement: the PDF function (statement-files-client.ts httpPdfReader).
   * Absent: a PDF that would be read is refused as the PDF function out of reach.
   */
  readPdf?: PdfReader;
  /**
   * NETT_BILLING_ENFORCE is on in this runtime (docs/billing.md §4, D-173): every tool call needs
   * access (`billing.requireAccess`), checked before the tool runs. Absent or false: no check.
   */
  requireSubscription?: boolean;
}

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** What a failed call tells the agent: the code, a plain message, and the AI error's reason or refusal. */
export interface DescribedError {
  code: string;
  message: string;
  /** `ai_unavailable`: why (off, cap, outage, timeout). */
  reason?: string;
  /** `conflict` on a proposal: which refusal (stale, moved_on, …; docs/ai.md §10.2). */
  refusal?: string;
  /** With `bank_feed_duplicate`: the existing payments the entry may duplicate (D-128). */
  transactionIds?: string[];
}

function errorResult(
  code: string,
  message: string,
  extra: Omit<DescribedError, 'code' | 'message'> = {},
): ToolResult {
  const why = extra.reason ?? extra.refusal;
  const text = `Error (${why === undefined ? code : `${code}: ${why}`}): ${message}`;
  const result: ToolResult = { content: [{ type: 'text', text }], isError: true };
  if (why === undefined) return result;
  return { ...result, structuredContent: { error: { code, message, ...extra } } };
}

const READ_ONLY_MESSAGE =
  'This token is read-only. Ask the user to create a read+write token in Nett (Settings, Agents) to make changes.';

/**
 * The subscription refusal (D-173, D-163): `Error (subscription_required): …` with a structured
 * error, whether the call path's check or a use-case raised it.
 */
function subscriptionRequiredResult(): ToolResult {
  const code = 'subscription_required';
  const message = billing.SUBSCRIPTION_REQUIRED_MESSAGE;
  return {
    content: [{ type: 'text', text: `Error (${code}): ${message}` }],
    isError: true,
    structuredContent: { error: { code, message } },
  };
}

/**
 * Whether the agent's person may use Nett now, when the runtime enforces the subscription: refused
 * calls get the refusal (audited as a denial of the tool, except the bank feed preview, which is
 * unaudited by design), null otherwise. A read-only transaction; no tool has run.
 */
async function subscriptionRefusal(
  deps: CallDeps,
  principal: AgentPrincipal,
  call: { action: string; audited: boolean },
): Promise<ToolResult | null> {
  if (deps.requireSubscription !== true) return null;
  try {
    await withUser(deps.sql, principal.actor, async (ctx) => billing.requireAccess(ctx, 'workspace'), {
      readOnly: true,
      now: deps.now?.(),
    });
    return null;
  } catch (error) {
    if (!billing.isSubscriptionRequired(error)) throw error;
    if (call.audited) {
      // The row `audited` writes for any denial a use-case throws (D-163): the same rule, the same shape.
      await audit(deps.sql, principal.actor, {
        action: call.action,
        outcome: 'denied',
        detail: { error: 'permission_denied' },
      });
    }
    return subscriptionRequiredResult();
  }
}

/** A plain message for the agent. Never internal details: unknown failures get a generic text. */
export function describeError(error: unknown): DescribedError {
  if (error instanceof PdfReaderUnavailableError) {
    return { code: 'unavailable', message: PDF_READER_UNAVAILABLE_WORDS };
  }
  if (error instanceof NettError) {
    if (error.code === 'permission_denied') return { code: error.code, message: error.message };
    if (error.code === 'not_implemented') {
      return { code: error.code, message: 'This tool is not available yet.' };
    }
    const reason = aiUnavailableReason(error);
    if (reason !== null) return { code: error.code, message: error.message, reason };
    const duplicate = feedDuplicateDetail(error);
    if (duplicate !== null) return { code: error.code, message: error.message, ...duplicate };
    const refusal = error.detail?.refusal;
    if (error.code === 'conflict' && typeof refusal === 'string') {
      return { code: error.code, message: error.message, refusal };
    }
    return { code: error.code, message: error.message };
  }
  if (isPermissionError(error)) return { code: 'permission_denied', message: READ_ONLY_MESSAGE };
  const code: unknown = typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : undefined;
  if (typeof code === 'string' && code.startsWith('23')) {
    return { code: 'invalid_input', message: 'Nett refused this change: it would break a ledger rule.' };
  }
  return { code: 'internal', message: 'Something went wrong in Nett. Try again later.' };
}

function inputErrorMessage(issues: z.core.$ZodIssue[]): string {
  return `invalid input. ${z.prettifyError(new z.ZodError(issues)).replaceAll('\n', ' ')}`;
}

function successResult(output: ToolOutput): ToolResult {
  const formatted = withFormattedMoney(output);
  const structured =
    typeof formatted === 'object' && formatted !== null && !Array.isArray(formatted) ? formatted : {};
  return {
    content: [{ type: 'text', text: JSON.stringify(structured) }],
    structuredContent: { ...structured },
  };
}

/** Adds in-app links where an agent may want to send the user (import results, transactions). */
function withLinks(output: ToolOutput, appUrl: string | null | undefined): ToolOutput {
  if (appUrl === null || appUrl === undefined) return output;
  const base = appUrl.replace(/\/+$/u, '');
  const linkTo = (value: unknown, path: (id: string) => string, key = 'id'): unknown => {
    if (typeof value !== 'object' || value === null) return value;
    const id: unknown = Reflect.get(value, key);
    return typeof id === 'string' ? { ...value, link: `${base}${path(id)}` } : value;
  };
  const out: ToolOutput = { ...output };
  if ('import' in out) out.import = linkTo(out.import, (id) => `/import/${id}`, 'importId');
  if ('transaction' in out) out.transaction = linkTo(out.transaction, (id) => `/timeline?t=${id}`);
  return out;
}

export async function callTool(
  deps: CallDeps,
  principal: AgentPrincipal,
  name: string,
  rawArgs: unknown,
): Promise<ToolResult> {
  const { sql } = deps;
  const { actor } = principal;
  if (!isToolName(name)) {
    await audit(sql, actor, {
      action: 'mcp.unknown_tool',
      outcome: 'error',
      detail: { tool: name.slice(0, 64) },
    });
    return errorResult(
      'not_found',
      `unknown tool "${name.slice(0, 64)}". Available: ${Object.keys(TOOL_SCOPES).join(', ')}.`,
    );
  }
  const action = `mcp.${name}`;
  const tool = preparedTool(name);
  if (tool.scope === 'read_write' && principal.scope !== 'read_write') {
    await audit(sql, actor, { action, outcome: 'denied', detail: { error: 'permission_denied' } });
    return errorResult('permission_denied', READ_ONLY_MESSAGE);
  }
  const prepared = tool.prepare(rawArgs);
  if (!prepared.ok) {
    if (name !== 'preview_bank_feed') {
      await audit(sql, actor, { action, outcome: 'error', detail: { error: 'invalid_input' } });
    }
    return errorResult('invalid_input', inputErrorMessage(prepared.issues));
  }
  const useCases = deps.useCases ?? defaultUseCases;
  const { ready } = prepared;
  try {
    const refused = await subscriptionRefusal(deps, principal, {
      action,
      audited: name !== 'preview_bank_feed',
    });
    if (refused !== null) return refused;
    if (name === 'preview_bank_feed' && !ready.own) {
      return successResult(
        await withUser(sql, actor, async (ctx) => ready.run(ctx, useCases), {
          readOnly: true,
          now: deps.now?.(),
        }),
      );
    }
    // A tool that audits itself (explain_question, answer_proposal, import_statement) runs with no
    // transaction around it.
    const output = ready.own
      ? await ready.run(
          {
            sql,
            actor,
            ports: deps.aiPorts ?? null,
            readPdf: deps.readPdf ?? httpPdfReader(null),
            now: deps.now?.(),
          },
          useCases,
        )
      : await audited(
          sql,
          actor,
          {
            action,
            readOnly: tool.scope === 'read',
            now: deps.now?.(),
            target: tool.target,
            resultDetail: tool.detail,
          },
          async (ctx) => ready.run(ctx, useCases),
        );
    return successResult(withLinks(output, deps.appUrl));
  } catch (error) {
    return toolErrorResult(error);
  }
}

/** A failed call as the agent receives it: the text, and the structured error when it has a refusal or reason. */
export function toolErrorResult(error: unknown): ToolResult {
  if (billing.isSubscriptionRequired(error)) return subscriptionRequiredResult();
  const { code, message, ...extra } = describeError(error);
  return errorResult(code, message, extra);
}
