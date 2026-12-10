/**
 * App API for the iPhone app (docs/ios/ARCHITECTURE.md §4). A thin adapter: auth, routing, limits,
 * audit and every endpoint live in packages/app-api (createAppApiHandler), tested in Node.
 * Served at /functions/v1/app; requests arrive as /app/v1/...
 */
import { createDb, createSupabaseBlobStore, openAiPorts, registerBlobStore } from '@nett/server';
import { createAuthAdmin } from '@nett/server/platform/auth-admin.ts';
import { removeOwnerObjects } from '@nett/server/platform/demo-storage.ts';
import { edgeModelCheck } from '@nett/server/ai/provider-check.ts';
import { statementFilesReader } from '@nett/server/platform/statement-files-client.ts';
import { supabaseOAuth } from '@nett/mcp/auth.ts';
import { createAppApiHandler } from '../../../packages/app-api/src/index.ts';
import { functionEnv } from '../_shared/env.ts';

const env = functionEnv();
const storage = env.storageKey === null ? null : { url: env.SUPABASE_URL, secretKey: env.storageKey };
if (storage !== null) registerBlobStore(createSupabaseBlobStore(storage));

// Tokens carry the public issuer; the key set may be reached through the runtime's own URL
// (local stack: http://kong:8000), as in the mcp function.
const publicUrl = (env.NETT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL).replace(/\/+$/u, '');
const jwksUrl = `${env.SUPABASE_URL.replace(/\/+$/u, '')}/auth/v1/.well-known/jwks.json`;

const app = createAppApiHandler({
  sql: createDb(env.NETT_DB_URL, { max: 2 }),
  auth: supabaseOAuth(`${publicUrl}/auth/v1`, jwksUrl),
  ai: openAiPorts(env.OPENAI_API_KEY),
  // PDFs are read by the PDF function (statement-files), never here (D-135).
  readPdf: statementFilesReader(env.SUPABASE_URL, env.storageKey),
  onError: (error) => {
    // Never the request: only what failed. The function's one log line (the platform collects stderr).
    // oxlint-disable-next-line no-console -- the one log sink of this function
    console.error('app api error', error instanceof Error ? `${error.name}: ${error.message}` : 'unknown');
  },
  // Start over: the owner's statement files and receipt photos, after the reset committed (as
  // the web's startOverAction). Without a Storage key the handler logs that they stayed.
  removeOwnerFiles:
    storage === null ? undefined : async (userId: string) => removeOwnerObjects(storage, userId),
  // Delete account: the shared deletion's Storage and Auth Admin, with the same secret key. Without
  // it the app is told deleting isn't available, before anything changes.
  accountDeletion: storage === null ? undefined : { storage, authAdmin: createAuthAdmin(storage) },
  // Explore the demo: Auth Admin mints the demo account's one-time sign-in (the same secret key).
  // Without the key or DEMO_USER_EMAIL the app is told the demo isn't available. Nobody signs in
  // for it, so it gets its own pool of one connection: a flood of anonymous calls can only starve
  // the demo, never the two connections signed-in iPhone users share. A global cap on demo mints
  // (the web's and the app's) is queued as a follow-up.
  demo:
    storage === null || env.DEMO_USER_EMAIL === null
      ? undefined
      : {
          authAdmin: createAuthAdmin(storage),
          email: env.DEMO_USER_EMAIL,
          sql: createDb(env.NETT_DB_URL, { max: 1 }),
        },
});

Deno.serve(async (request) => {
  if (new URL(request.url).pathname === '/app/ops/ai-model') {
    return edgeModelCheck(request, { projectKey: env.modelCheckKey, apiKey: env.OPENAI_API_KEY });
  }
  return app(request);
});
