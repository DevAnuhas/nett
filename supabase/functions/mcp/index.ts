/**
 * Remote MCP server (ARCHITECTURE.md §8.3, §9). A thin adapter: auth, tools, audit and protocol
 * handling live in packages/mcp (createNettMcpHandler), tested in Node.
 */
import { billing, createDb, createSupabaseBlobStore, openAiPorts, registerBlobStore } from '@nett/server';
import { createNettMcpHandler, supabaseOAuth } from '@nett/mcp';
import { statementFilesReader } from '@nett/server/platform/statement-files-client.ts';
import { functionEnv } from '../_shared/env.ts';

const env = functionEnv();
if (env.storageKey !== null) {
  registerBlobStore(createSupabaseBlobStore({ url: env.SUPABASE_URL, secretKey: env.storageKey }));
}

// Public URLs (what clients and token issuers see) can differ from SUPABASE_URL inside the
// runtime (local stack: http://kong:8000), so they are configurable.
const publicUrl = (env.NETT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL).replace(/\/+$/u, '');
const issuer = `${publicUrl}/auth/v1`;

Deno.serve(
  createNettMcpHandler({
    sql: createDb(env.NETT_DB_URL, { max: 2 }),
    resourceUrl: env.NETT_MCP_URL ?? `${publicUrl}/functions/v1/mcp`,
    authorizationServer: issuer,
    oauth: supabaseOAuth(issuer, `${env.SUPABASE_URL.replace(/\/+$/u, '')}/auth/v1/.well-known/jwks.json`),
    appUrl: env.NETT_APP_URL,
    // The model for explain_question and answer_proposal; none without OPENAI_API_KEY (AI then off).
    // With NETT_BILLING_ENFORCE=on the AI also pauses for a person without access (D-173).
    aiPorts: billing.aiPortsUnderBilling(openAiPorts(env.OPENAI_API_KEY), env.NETT_BILLING_ENFORCE),
    // NETT_BILLING_ENFORCE=on: every tool call needs a subscription (docs/billing.md §4). Off by default.
    requireSubscription: env.NETT_BILLING_ENFORCE,
    // PDFs are read by the PDF function (statement-files), never here (D-135).
    readPdf: statementFilesReader(env.SUPABASE_URL, env.storageKey),
    onSessionCheckError: (error) => {
      // Never the request: only why the database could not say whether an OAuth token's session is
      // live (the client got a 503). The platform collects stderr, as for the app function.
      // oxlint-disable-next-line no-console -- the one log sink of this function
      console.error('mcp session check failed', `${error.name}: ${error.message}`);
    },
  }),
);
