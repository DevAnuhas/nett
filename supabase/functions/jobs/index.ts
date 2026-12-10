/**
 * The hourly jobs that need a vendor's key (D-180). A thin adapter: the runner, the route and each
 * area's jobs live in packages/server (jobs/http.ts, jobs/runner.ts, billing/jobs.ts), tested in
 * Node. pg_cron calls POST /functions/v1/jobs/hourly through pg_net with JOBS_SECRET; requests
 * arrive as /jobs/hourly. `verify_jwt` is off (config.jsonc): pg_cron has no Supabase JWT.
 *
 * Registered: billing's three jobs, then news's four (news/jobs.ts). Sign-in adds its own with its
 * slice.
 */
import { createDb } from '@nett/server/db.ts';
import { billingJobs } from '@nett/server/billing/jobs.ts';
import { revenueCatPort } from '@nett/server/billing/revenuecat.ts';
import { createJobsHandler } from '@nett/server/jobs/http.ts';
import { newsLinks } from '@nett/server/news/emails.ts';
import { newsJobs } from '@nett/server/news/jobs.ts';
import { resendPort } from '@nett/server/news/resend.ts';
import { functionEnv } from '../_shared/env.ts';

const env = functionEnv();
// Fails at cold start, loudly, rather than answering requests it cannot authenticate.
if (env.JOBS_SECRET === null) throw new Error('jobs: JOBS_SECRET is required');
const { REVENUECAT_SECRET_KEY: secretKey, REVENUECAT_PROJECT_ID: projectId } = env;
// Without a RevenueCat key, billing's RevenueCat jobs record themselves as skipped.
const revenueCat = secretKey === null || projectId === null ? null : revenueCatPort({ secretKey, projectId });
// Without Resend's key or the token secret, news's Resend jobs record themselves as skipped.
const { RESEND_NEWS_API_KEY: resendKey, NEWS_TOKEN_SECRET: newsSecret } = env;
const news =
  resendKey === null || newsSecret === null
    ? null
    : {
        resend: resendPort({ apiKey: resendKey }),
        tokenSecret: newsSecret,
        dailyCap: env.NEWS_DAILY_CAP,
        links: newsLinks({
          siteUrl: env.NEWS_SITE_URL,
          appUrl: env.NETT_APP_URL,
          supabaseUrl: env.NETT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL,
        }),
        onError: (what: string, error: unknown) => {
          // oxlint-disable-next-line no-console -- the one log sink of this function
          console.error('jobs', what, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown');
        },
      };

Deno.serve(
  createJobsHandler({
    sql: createDb(env.NETT_DB_URL, { max: 2 }),
    secret: env.JOBS_SECRET,
    jobs: [...billingJobs(revenueCat), ...newsJobs(news)],
    onError: (job, error) => {
      // Never data: the job and what failed. The platform collects stderr.
      // oxlint-disable-next-line no-console -- the one log sink of this function
      console.error('jobs', job, error instanceof Error ? `${error.name}: ${error.message}` : 'unknown');
    },
  }),
);
