/**
 * Contract fixtures (docs/ios/ARCHITECTURE.md §4.4). Runs the steps of contract-steps.ts, in order,
 * through the real handler against a freshly seeded ledger, and
 * - by default: checks each response has the same SHAPE as packages/app-api/fixtures/<name>.json
 *   (contract-kit.ts says what "same" means) and that the fixture's request is the step's;
 * - with NETT_APP_FIXTURES=write (packages/app-api/scripts/export-fixtures.sh): writes the
 *   fixtures from the real responses instead.
 * Drift on either side (server shapes, or fixtures the Swift tests decode) fails here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ROUTES } from '../../src/endpoints.ts';
import { matchRoute } from '../../src/routes.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { loadBytes } from '../../../../scripts/lib/scenarios/load.ts';
import { normalize, resolve, shapeDiff, shapeOf } from './contract-kit.ts';
import type { Fixture } from './contract-kit.ts';
import { OVERSIZED, steps } from './contract-steps.ts';
import type { Caller, Step } from './contract-steps.ts';
import { readFixture, readIndex, writeFixture, writeIndex } from './fixture-files.ts';
import {
  appApi,
  appApiDuringAuthOutage,
  appApiForDeletion,
  appApiWithScriptedAi,
  demoMinting,
  endSessions,
  groupMemberQuestion,
  tickingClock,
} from './kit.ts';
import type { Api, DeletionApi, Reply } from './kit.ts';
import { API_START, seedAiUser, seedContractOwner } from './seed.ts';
import type { Seeded } from './seed.ts';
// oxlint-disable-next-line import/max-dependencies -- the SMS sender routes' inline exchanges count as covered until their fixture files are added
import { SMS_SENDER_FIXTURES } from './sms-senders-contract.ts';

const WRITE = process.env.NETT_APP_FIXTURES === 'write';
/** The burst user's frozen minute: the 21st write of it is the 429 fixture. */
const BURST_MINUTE = new Date('2026-12-01T05:00:00.000Z');
const RECORDED_HEADERS = ['allow', 'retry-after'] as const;

interface Run {
  owner: Seeded;
  users: Record<Exclude<Caller, 'none' | 'outage' | 'ai-off'>, TestUser>;
  /** The handler with Delete account's Storage and Auth Admin (the server tests' fakes). */
  deletion: DeletionApi;
  api: Api;
  aiApi: Api;
  aiOffApi: Api;
  burstApi: Api;
  outageApi: Api;
  refs: Record<string, string>;
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary);
}

function recordedHeaders(reply: Reply): Record<string, string> | undefined {
  const entries = RECORDED_HEADERS.flatMap((name) => {
    const value = reply.headers.get(name);
    return value === null ? [] : [[name, value] as const];
  });
  return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/** What the fixture says was sent: the step with its placeholders. */
function requestOf(step: Step): Fixture['request'] {
  return { method: step.method, path: step.path, query: step.query ?? {}, body: step.body ?? null };
}

async function send(run: Run, step: Step): Promise<Reply> {
  const refs = { ...run.refs, unknown: crypto.randomUUID(), oversized: OVERSIZED };
  const caller = step.caller ?? 'owner';
  const opts = {
    query: step.query === undefined ? undefined : resolve(step.query, refs),
    body: step.body === undefined ? undefined : resolve(step.body, refs),
  };
  const path = resolve(step.path, refs);
  if (caller === 'none') return run.api.call(null, step.method, path, opts);
  if (caller === 'ai') return run.aiApi.call(run.users.ai, step.method, path, opts);
  if (caller === 'ai-off') return run.aiOffApi.call(run.users.ai, step.method, path, opts);
  if (caller === 'outage') return run.outageApi.call(run.users.owner, step.method, path, opts);
  if (caller === 'deleter') {
    // The deletion removes the stored files through Storage: a fake bucket, for this call only.
    const { deleter } = run.users;
    return run.deletion.withFiles(
      deleter,
      async () => run.deletion.api.call(deleter, step.method, path, opts),
      step.storageFaults,
    );
  }
  if (caller !== 'burst') return run.api.call(run.users[caller], step.method, path, opts);
  for (let i = 0; i < 20; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- fill the minute's 20 writes first
    await run.burstApi.call(run.users.burst, 'PATCH', '/v1/me', { body: { digestHour: 6 } });
  }
  return run.burstApi.call(run.users.burst, step.method, path, opts);
}

/** Problems with one step's reply against its fixture (or none, writing it in write mode). */
async function check(run: Run, step: Step, reply: Reply): Promise<string[]> {
  const fixture: Fixture = {
    request: requestOf(step),
    response: {
      status: reply.status,
      headers: recordedHeaders(reply),
      body: normalize(reply.body, run.refs),
    },
  };
  if (WRITE) {
    await writeFixture(step.name, fixture);
    return reply.status === step.status
      ? []
      : [`${step.name}: status ${reply.status}, step says ${step.status}`];
  }
  const recorded = await readFixture(step.name);
  const problems: string[] = [];
  if (JSON.stringify(recorded.request) !== JSON.stringify(fixture.request)) {
    problems.push(`${step.name}: the fixture's request is not the step's (export the fixtures again)`);
  }
  if (recorded.response.status !== reply.status) {
    problems.push(`${step.name}: status ${reply.status}, fixture ${recorded.response.status}`);
  }
  return [
    ...problems,
    ...shapeDiff(shapeOf(recorded.response.body), shapeOf(fixture.response.body)).map(
      (p) => `${step.name}: ${p}`,
    ),
  ];
}

/** The route a step (or a fixture's request) calls ('unrouted' for the 405 fixture). */
function routeOf(step: Pick<Step, 'path'> & { method: string }): string {
  const path = step.path.replaceAll(/<[^>]+>/gu, '00000000-0000-4000-8000-000000000000');
  const match = matchRoute(ROUTES, step.method, path);
  return match.kind === 'route' ? `${match.route.method} ${match.route.pattern}` : 'unrouted';
}

async function runSteps(run: Run): Promise<string[]> {
  const held = base64(await loadBytes('broken-row-nov-2026', 'combank.csv'));
  const problems: string[] = [];
  for (const step of steps(held)) {
    // oxlint-disable-next-line no-await-in-loop -- the steps build on each other, in order
    const reply = await send(run, step);
    // Captured before normalising, so a new id shows by its name (<rule:group>) in the fixture.
    if (reply.status === step.status && step.capture !== undefined) {
      Object.assign(run.refs, step.capture(reply.body));
    }
    // oxlint-disable-next-line no-await-in-loop -- see above
    problems.push(...(await check(run, step, reply)));
  }
  const order = steps(held).map((s) => s.name);
  if (WRITE) await writeIndex({ order });
  const index = await readIndex();
  if (JSON.stringify(index.order) !== JSON.stringify(order)) {
    problems.push('fixtures/index.json is not the step order');
  }
  return problems;
}

describe('contract fixtures', () => {
  let run: Run;

  beforeAll(async () => {
    const owner = await seedContractOwner();
    const demo = await createTestUser('app-contract-demo');
    const burst = await createTestUser('app-contract-burst');
    const ended = await createTestUser('app-contract-ended');
    const deleter = await createTestUser('app-contract-deleter');
    const ai = await createTestUser('app-contract-ai');
    const { world, start, ports } = await seedAiUser(ai, { followUp: true });
    await testSql()`update nett.profiles set is_demo = true where owner_id = ${demo.userId}`;
    // Refile is switched off for the release; its fixtures describe the switched-on contract. The
    // demo's Auth Admin mints for the demo user, with a synthetic token hash.
    const api = await appApi({
      now: tickingClock(API_START),
      features: { refile: true },
      demo: {
        email: 'demo@example.test',
        authAdmin: demoMinting(demo.userId, 'sample-demo-token-hash').authAdmin,
        sql: testSql(),
      },
    });
    // Signed in once, then signed out everywhere: `call` keeps sending the token it minted.
    await api.tokenFor(ended);
    await endSessions(ended);
    run = {
      owner,
      users: { owner: owner.user, demo, burst, ended, deleter, ai },
      deletion: await appApiForDeletion({ now: tickingClock(API_START) }),
      api,
      aiApi: await appApiWithScriptedAi({ ai: ports, now: tickingClock(start) }),
      aiOffApi: await appApiWithScriptedAi({ now: tickingClock(start) }),
      burstApi: await appApi({ now: () => BURST_MINUTE }),
      outageApi: await appApiDuringAuthOutage(),
      refs: {
        ...owner.refs,
        user: owner.user.userId,
        'ai:question': world.billQuestion,
        // The queue does not list it; a `?q=` link can (get-question).
        'question:member': await groupMemberQuestion(api, owner.user, 'SAMPLE SUPERMARKET'),
      },
    };
  });

  afterAll(async () => {
    await deleteTestUsers(
      run.owner.user,
      run.users.demo,
      run.users.burst,
      run.users.ended,
      run.users.deleter,
      run.users.ai,
    );
    await run.deletion.end();
  });

  it('answers every fixture request with the fixture’s status and shape', async () => {
    await expect(runSteps(run)).resolves.toStrictEqual([]);
  });

  it('has a fixture step for every route, or an inline frozen exchange until its file is added', () => {
    const covered = new Set([
      ...steps('').map((step) => routeOf(step)),
      ...SMS_SENDER_FIXTURES.map(({ fixture }) => routeOf(fixture.request)),
    ]);
    const routes = ROUTES.map((r) => `${r.method} ${r.pattern}`);
    expect(routes.filter((r) => !covered.has(r))).toStrictEqual([]);
  });

  it('names every fixture once, the inline ones included (they become files of the same name)', () => {
    const names = [...steps('').map((s) => s.name), ...SMS_SENDER_FIXTURES.map((f) => f.name)];
    expect(new Set(names).size).toBe(names.length);
  });
});
