/**
 * News (docs/email.md "Senders on nettsavings.com", D-158, D-176). A thin adapter: the routes, the
 * limits, the footer, the confirmation, the one-click unsubscribe and Resend's webhook live in
 * packages/server (news/http.ts and the modules beside it), tested in Node. Served at
 * /functions/v1/news; requests arrive as /news/<route>. `verify_jwt` is off (config.jsonc): the
 * website's visitors, mail providers and Resend have no Supabase JWT.
 *
 * The full-access Resend key lives here and in `jobs`, nowhere else (D-158, D-180).
 */
import { createDb } from '@nett/server/db.ts';
import { newsLinks } from '@nett/server/news/emails.ts';
import { createNewsHandler } from '@nett/server/news/http.ts';
import { resendPort } from '@nett/server/news/resend.ts';
import { functionEnv } from '../_shared/env.ts';

const env = functionEnv();
const { RESEND_NEWS_API_KEY: apiKey, NEWS_TOKEN_SECRET: tokenSecret } = env;
// Fails at cold start, loudly, rather than answering requests it cannot serve. Without the webhook
// secret the function runs, and refuses every webhook delivery (401) until it is set.
if (apiKey === null || tokenSecret === null) {
  throw new Error('news: RESEND_NEWS_API_KEY and NEWS_TOKEN_SECRET are required');
}

Deno.serve(
  createNewsHandler({
    sql: createDb(env.NETT_DB_URL, { max: 2 }),
    resend: resendPort({ apiKey }),
    tokenSecret,
    dailyCap: env.NEWS_DAILY_CAP,
    links: newsLinks({
      siteUrl: env.NEWS_SITE_URL,
      appUrl: env.NETT_APP_URL,
      supabaseUrl: env.NETT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL,
    }),
    webhookSecret: env.RESEND_WEBHOOK_SECRET,
    onError: (what, error) => {
      // Never a request, a body, an address or a token: only what failed. The platform collects stderr.
      // oxlint-disable-next-line no-console -- the one log sink of this function
      console.error(what, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown');
    },
  }),
);
