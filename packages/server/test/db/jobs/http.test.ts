/**
 * The `jobs` function's handler over real Requests (D-180): one route, POST /jobs/hourly, with
 * pg_cron's bearer secret compared in constant time before anything runs, answering each job's
 * outcome (never data). Test jobs with unique names stand in for the areas' jobs.
 */
import { describe, expect, it } from 'vitest';
import { createJobsHandler } from '../../../src/jobs/http.ts';
import type { Job } from '../../../src/jobs/runner.ts';
import { testSql } from '../helpers.ts';

const SECRET = 'sample-jobs-secret-0123456789abcdef0123';

function request(opts: { auth?: string | null; method?: string; url?: string } = {}): Request {
  const auth = opts.auth === undefined ? `Bearer ${SECRET}` : opts.auth;
  const method = opts.method ?? 'POST';
  return new Request(opts.url ?? 'http://localhost/jobs/hourly', {
    method,
    headers: auth === null ? {} : { authorization: auth },
    ...(method === 'POST' ? { body: '{}' } : {}),
  });
}

function counting(): { jobs: Job[]; ran: string[] } {
  const ran: string[] = [];
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const jobs: Job[] = ['one', 'two'].map((label) => ({
    name: `test.${label}_${suffix}`,
    run: async () => {
      ran.push(label);
      return { counts: { done: 1 } };
    },
  }));
  return { jobs, ran };
}

async function answer(response: Response): Promise<[number, unknown]> {
  return [response.status, (await response.json()) as unknown];
}

describe('the jobs function', () => {
  it('runs every registered job and answers their outcomes', async () => {
    const { jobs, ran } = counting();
    const handler = createJobsHandler({ sql: testSql(), secret: SECRET, jobs });
    await expect(answer(await handler(request()))).resolves.toStrictEqual([
      200,
      { status: 'done', jobs: Object.fromEntries(jobs.map((j) => [j.name, 'ok'])) },
    ]);
    expect(ran).toStrictEqual(['one', 'two']);
  });

  it.each([
    ['no Authorization', null],
    ['a wrong secret', 'Bearer not-the-jobs-secret-0123456789abcdef'],
    ['the secret without its scheme', SECRET],
    ['another scheme', `Basic ${SECRET}`],
  ])('refuses %s with 401 and runs nothing', async (_what, auth) => {
    const { jobs, ran } = counting();
    const handler = createJobsHandler({ sql: testSql(), secret: SECRET, jobs });
    await expect(answer(await handler(request({ auth })))).resolves.toStrictEqual([
      401,
      { status: 'unauthorized' },
    ]);
    expect(ran).toStrictEqual([]);
  });

  it.each([null, ''])('refuses everything when no secret is configured (%j)', async (secret) => {
    const { jobs, ran } = counting();
    const handler = createJobsHandler({ sql: testSql(), secret, jobs });
    await expect(answer(await handler(request({ auth: 'Bearer ' })))).resolves.toStrictEqual([
      401,
      { status: 'unauthorized' },
    ]);
    expect(ran).toStrictEqual([]);
  });

  it.each([
    ['another path', 'http://localhost/jobs/daily'],
    ['the function root', 'http://localhost/jobs'],
  ])('answers %s with 404', async (_what, url) => {
    const handler = createJobsHandler({ sql: testSql(), secret: SECRET, jobs: [] });
    await expect(answer(await handler(request({ url })))).resolves.toStrictEqual([
      404,
      { status: 'not_found' },
    ]);
  });

  it('answers GET with 405, allowing POST', async () => {
    const response = await createJobsHandler({ sql: testSql(), secret: SECRET, jobs: [] })(
      request({ method: 'GET' }),
    );
    expect(response.headers.get('allow')).toBe('POST');
    await expect(answer(response)).resolves.toStrictEqual([405, { status: 'method_not_allowed' }]);
  });

  it('answers every job as an error, never a crash, when the database is down', async () => {
    const { jobs } = counting();
    const errors: string[] = [];
    const handler = createJobsHandler({
      sql: testSql(),
      secret: SECRET,
      jobs,
      now: () => new Date(Number.NaN),
      onError: (job) => {
        errors.push(job);
      },
    });
    const [status, body] = await answer(await handler(request()));
    expect(status).toBe(200);
    expect(body).toStrictEqual({
      status: 'done',
      jobs: Object.fromEntries(jobs.map((j) => [j.name, 'error'])),
    });
    expect(errors).toStrictEqual(jobs.map((j) => j.name));
  });
});
