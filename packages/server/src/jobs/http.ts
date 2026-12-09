/**
 * The `jobs` Edge Function's handler (D-180) over Web-standard Request/Response, runtime-agnostic
 * and tested in Node with real Requests:
 *
 *   POST /jobs/hourly    Authorization: Bearer <JOBS_SECRET>
 *
 * pg_cron calls it hourly through pg_net (nett.call_function). The secret is compared in constant
 * time before anything runs; a missing one refuses everything. The answer is each job's outcome by
 * name (ok, error, skipped, busy), never data; the details are in nett.job_runs.
 */
import type { Sql } from '../db.ts';
import { json } from '../platform/http.ts';
import { bearerToken, timingSafeEqualText } from '../platform/tokens.ts';
import { runJobs } from './runner.ts';
import type { Job } from './runner.ts';

const ROUTE = '/jobs/hourly';

export interface JobsHandlerDeps {
  sql: Sql;
  /** JOBS_SECRET. Null or empty: every request is refused. */
  secret: string | null;
  /** Every area's registered jobs, in the order they run. */
  jobs: readonly Job[];
  /** The run's clock (tests inject it). */
  now?: () => Date;
  /** A job that failed (the function's log). */
  onError?: (job: string, error: unknown) => void;
}

async function authorized(req: Request, secret: string | null): Promise<boolean> {
  if (secret === null || secret === '') return false;
  return timingSafeEqualText(bearerToken(req.headers.get('authorization')) ?? '', secret);
}

export function createJobsHandler(deps: JobsHandlerDeps): (req: Request) => Promise<Response> {
  return async (req) => {
    if (new URL(req.url).pathname !== ROUTE) return json({ status: 'not_found' }, 404);
    if (req.method !== 'POST') return json({ status: 'method_not_allowed' }, 405, { allow: 'POST' });
    if (!(await authorized(req, deps.secret))) return json({ status: 'unauthorized' }, 401);
    await req.body?.cancel().catch(() => null);
    const jobs = await runJobs(deps.sql, deps.jobs, { now: deps.now, onError: deps.onError });
    return json({ status: 'done', jobs }, 200);
  };
}
