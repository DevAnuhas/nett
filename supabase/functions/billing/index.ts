/**
 * The RevenueCat webhook (docs/billing.md §5, D-154). A thin adapter: authentication, limits, the
 * once-per-event record, the RevenueCat reads and the audit live in packages/server
 * (billing/webhook-http.ts, billing.ts), tested in Node. Served at /functions/v1/billing; requests
 * arrive as /billing/revenuecat. `verify_jwt` is off (config.jsonc): RevenueCat has no Supabase JWT.
 */
import { createDb } from '@nett/server/db.ts';
import { revenueCatPort } from '@nett/server/billing/revenuecat.ts';
import { createBillingHandler } from '@nett/server/billing/webhook-http.ts';
import { functionEnv } from '../_shared/env.ts';

const env = functionEnv();
const { REVENUECAT_WEBHOOK_AUTH: webhookAuth, REVENUECAT_SECRET_KEY: secretKey } = env;
const projectId = env.REVENUECAT_PROJECT_ID;
// Fails at cold start, loudly, rather than answering requests it cannot serve.
if (webhookAuth === null || secretKey === null || projectId === null) {
  throw new Error(
    'billing: REVENUECAT_WEBHOOK_AUTH, REVENUECAT_SECRET_KEY and REVENUECAT_PROJECT_ID are required',
  );
}

Deno.serve(
  createBillingHandler({
    sql: createDb(env.NETT_DB_URL, { max: 2 }),
    port: revenueCatPort({ secretKey, projectId }),
    webhookAuth,
    onError: (error) => {
      // Never the request or its body: only what failed. The platform collects stderr.
      // oxlint-disable-next-line no-console -- the one log sink of this function
      console.error(
        'billing webhook',
        error instanceof Error ? `${error.name}: ${error.message}` : 'unknown',
      );
    },
  }),
);
