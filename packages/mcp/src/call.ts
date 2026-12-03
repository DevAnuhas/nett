/**
 * The single path every MCP tool call takes (ARCHITECTURE.md §8.3, §9):
 *   unknown tool -> audited error · write tool with a read scope -> audited denied (never runs) ·
 *   invalid input -> audited error · otherwise audited('mcp.<tool>') with a read-only transaction
 *   for read tools. Results are JSON text plus structured content, every Money formatted.
 */
import { z } from 'zod';
import { NettError, audit, audited, isPermissionError } from '@nett/server';
import type { Actor, Sql } from '@nett/server';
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
}

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

function errorResult(code: string, message: string): ToolResult {
  return { content: [{ type: 'text', text: `Error (${code}): ${message}` }], isError: true };
}

const READ_ONLY_MESSAGE =
  'This token is read-only. Ask the user to create a read+write token in Nett (Settings, Agents) to make changes.';

/** A plain message for the agent. Never internal details: unknown failures get a generic text. */
export function describeError(error: unknown): { code: string; message: string } {
  if (error instanceof NettError) {
    if (error.code === 'permission_denied') return { code: error.code, message: error.message };
    if (error.code === 'not_implemented') {
      return { code: error.code, message: 'This tool is not available yet.' };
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
    await audit(sql, actor, { action, outcome: 'error', detail: { error: 'invalid_input' } });
    return errorResult('invalid_input', inputErrorMessage(prepared.issues));
  }
  try {
    const output = await audited(
      sql,
      actor,
      {
        action,
        readOnly: tool.scope === 'read',
        now: deps.now?.(),
        target: tool.target,
        resultDetail: tool.detail,
      },
      async (ctx) => prepared.run(ctx, deps.useCases ?? defaultUseCases),
    );
    return successResult(withLinks(output, deps.appUrl));
  } catch (error) {
    const { code, message } = describeError(error);
    return errorResult(code, message);
  }
}
