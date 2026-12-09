/**
 * createNettMcpHandler as this host runs it, from its environment (docs/mcp-server.md §5). The same
 * options the Supabase function `mcp` builds from its own, until that function is retired
 * (docs/mcp-server.md §6).
 */
import { createNettMcpHandler, supabaseOAuth } from '@nett/mcp';
import type { NettMcpOptions } from '@nett/mcp';
import { billing, createDb, createSupabaseBlobStore, openAiPorts, registerBlobStore } from '@nett/server';
import type { Sql } from '@nett/server';
import type { McpEnv } from './env.ts';
import type { WebHandler } from './mount.ts';

/** At most two connections per instance through the transaction pooler (docs/mcp-server.md §5). */
export const POOL_SIZE = 2;

function withoutTrailingSlash(url: string): string {
  return url.replace(/\/+$/u, '');
}

/** The handler's options from the environment, with the database `sql` already open. */
export function handlerOptions(env: McpEnv, sql: Sql): NettMcpOptions {
  // Tokens carry the public issuer; the key set is read through SUPABASE_URL, which a local stack
  // reaches by another name.
  const issuer = `${withoutTrailingSlash(env.NETT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL)}/auth/v1`;
  return {
    sql,
    resourceUrl: env.NETT_MCP_URL,
    authorizationServer: issuer,
    oauth: supabaseOAuth(issuer, `${withoutTrailingSlash(env.SUPABASE_URL)}/auth/v1/.well-known/jwks.json`),
    appUrl: env.NETT_APP_URL,
    // The model for explain_question and answer_proposal; none without OPENAI_API_KEY (AI then off).
    // With NETT_BILLING_ENFORCE=on it also pauses for a person without access (D-173).
    aiPorts: billing.aiPortsUnderBilling(openAiPorts(env.OPENAI_API_KEY ?? null), env.NETT_BILLING_ENFORCE),
    // NETT_BILLING_ENFORCE=on: every tool call needs a subscription (docs/billing.md §4). Off by default.
    requireSubscription: env.NETT_BILLING_ENFORCE,
    onSessionCheckError: (error) => {
      // Never the request: only why the database could not say whether an OAuth token's session is
      // live (the client got a 503). Vercel collects stderr.
      // oxlint-disable-next-line no-console -- the one log line of this host
      console.error('mcp session check failed', `${error.name}: ${error.message}`);
    },
  };
}

/** The production handler: storage registered, the pool opened, the options built. */
export function productionHandler(env: McpEnv): WebHandler {
  if (env.SUPABASE_SECRET_KEY !== undefined) {
    registerBlobStore(createSupabaseBlobStore({ url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY }));
  }
  return createNettMcpHandler(handlerOptions(env, createDb(env.NETT_DB_URL, { max: POOL_SIZE })));
}
