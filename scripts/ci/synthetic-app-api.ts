import assert from 'node:assert/strict';
import {
  createUser,
  deleteUser,
  emailActionLink,
  linkTokensIn,
  passwordSession,
} from '../../e2e/support/admin.ts';
import { e2eEnv } from '../../e2e/support/env.ts';
import home from '../../packages/app-api/fixtures/get-home.json' with { type: 'json' };
import me from '../../packages/app-api/fixtures/get-me.json' with { type: 'json' };
import questions from '../../packages/app-api/fixtures/get-questions.json' with { type: 'json' };
import transactions from '../../packages/app-api/fixtures/get-transactions.json' with { type: 'json' };
import { AI_DISCLOSURE_VERSION } from '../../packages/core/src/ai-disclosure.ts';
import { createDb, withUser } from '../../packages/server/src/db.ts';

const api = 'http://127.0.0.1:54321';
const dbUrl = process.env.DATABASE_URL ?? '';
const database = new URL(dbUrl);
assert.ok(
  process.env.GITHUB_ACTIONS === 'true' &&
    e2eEnv.supabaseUrl === api &&
    e2eEnv.functionsUrl === `${api}/functions/v1` &&
    database.protocol === 'postgresql:' &&
    database.host === '127.0.0.1:54322' &&
    database.username === 'nett_app',
  'This probe requires the isolated hosted CI stack',
);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameFields(actual: unknown, fixture: object, label: string): void {
  assert.ok(isObject(actual), `${label} must be an object`);
  assert.deepEqual(Object.keys(actual).toSorted(), Object.keys(fixture).toSorted(), `${label} fields`);
}

function itemWithId(list: unknown, id: string, label: string): Record<string, unknown> {
  assert.ok(Array.isArray(list), `${label} must be a list`);
  const item: unknown = list.find((value: unknown) => isObject(value) && value.id === id);
  assert.ok(isObject(item), `${label} must include the synthetic record`);
  return item;
}

async function call(
  token: string,
  path: string,
  { method = 'GET', body, status = 200 }: { method?: string; body?: object; status?: number } = {},
): Promise<Response> {
  const response = await fetch(`${e2eEnv.functionsUrl}/app${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  // Push paths contain synthetic tokens. Use the route family in logs rather than the full URL.
  const name = path.startsWith('/v1/push-tokens') ? '/v1/push-tokens' : path;
  assert.equal(response.status, status, `${method} ${name} failed`);
  return response;
}

async function json(token: string, path: string, body?: object): Promise<Record<string, unknown>> {
  const response = await call(token, path, body === undefined ? {} : { method: 'POST', body });
  const value: unknown = await response.json();
  assert.ok(isObject(value), `${path} returned no object`);
  return value;
}

function makeToken(): string {
  return crypto.randomUUID().replaceAll('-', '').repeat(2);
}

async function main(): Promise<void> {
  const user = await createUser('native-contract');
  const sql = createDb(dbUrl, { max: 1 });
  const actor = { type: 'web', userId: user.id } as const;
  try {
    const old = await passwordSession(user);
    const signedIn = await json(old.accessToken, '/v1/me');
    sameFields(signedIn, me.response.body, 'Legacy profile');
    sameFields(signedIn.onboarding, me.response.body.onboarding, 'Onboarding');
    assert.ok(isObject(signedIn.onboarding));
    sameFields(
      signedIn.onboarding.continued,
      me.response.body.onboarding.continued,
      'Onboarding continuation',
    );
    assert.equal(signedIn.userId, user.id);
    assert.equal(signedIn.email, user.email);
    await call(old.accessToken, '/ops/ai-model', { method: 'POST', status: 401 });
    const provider = await fetch(`${e2eEnv.functionsUrl}/app/ops/ai-model`, {
      method: 'POST',
      headers: { apikey: e2eEnv.secretKey },
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(provider.status, 503, 'Synthetic project key reaches the provider preflight');
    assert.deepEqual(await provider.json(), { modelAccessible: false });

    const aiProfile = '/v1/me?capability=ai-settings-v1';
    const beforeConsent = await json(old.accessToken, aiProfile);
    assert.equal(beforeConsent.aiDisclosureVersion, AI_DISCLOSURE_VERSION);
    assert.equal(beforeConsent.aiConsented, false);
    assert.equal(beforeConsent.aiConsent, null);
    const patch = { aiEnabled: true, aiConsent: { version: AI_DISCLOSURE_VERSION } };
    await call(old.accessToken, '/v1/me', { method: 'PATCH', body: patch, status: 400 });
    const agreement = await call(old.accessToken, aiProfile, { method: 'PATCH', body: patch });
    const consented: unknown = await agreement.json();
    assert.ok(isObject(consented));
    assert.equal(consented.aiConsented, true);
    assert.ok(isObject(consented.aiConsent));
    assert.equal(consented.aiConsent.version, AI_DISCLOSURE_VERSION);
    await call(old.accessToken, aiProfile, { method: 'PATCH', body: { aiEnabled: false } });
    const disabled = await json(old.accessToken, aiProfile);
    assert.equal(disabled.aiEnabled, false);
    sameFields(await json(old.accessToken, '/v1/me'), me.response.body, 'Legacy profile after consent');

    const added = await json(old.accessToken, '/v1/transactions', {
      amount: { minor: 85_000, currency: 'LKR' },
      direction: 'out',
      description: 'Sample uncategorised payment',
    });
    assert.ok(typeof added.id === 'string' && typeof added.questionId === 'string');
    const [summary, timeline, queue] = await Promise.all([
      json(old.accessToken, '/v1/home'),
      json(old.accessToken, '/v1/transactions'),
      json(old.accessToken, '/v1/questions?limit=50'),
    ]);
    sameFields(summary, home.response.body, 'Home');
    sameFields(summary.profile, home.response.body.profile, 'Home profile');
    sameFields(summary.queue, home.response.body.queue, 'Home queue');
    sameFields(timeline, transactions.response.body, 'Timeline');
    const row = itemWithId(timeline.items, added.id, 'Timeline');
    const [expectedRow] = transactions.response.body.items;
    assert.ok(expectedRow);
    sameFields(row, expectedRow, 'Timeline row');
    sameFields(queue, questions.response.body, 'Questions');
    const question = itemWithId(queue.singles, added.questionId, 'Questions');
    const [expectedCard] = questions.response.body.singles;
    assert.ok(expectedCard);
    sameFields(question, expectedCard, 'Question card');
    assert.ok(isObject(summary.queue));
    itemWithId(summary.queue.singles, added.questionId, 'Home questions');

    const legacyToken = makeToken();
    const token = makeToken();
    const binding = async (value: string) =>
      withUser(
        sql,
        actor,
        async ({ tx }) => {
          const [stored] = await tx<{ sign_in_session_id: string | null }[]>`
          select sign_in_session_id from nett.apns_tokens where token = ${value}`;
          return stored ?? null;
        },
        { readOnly: true },
      );
    await withUser(sql, actor, async ({ tx }) => {
      // A pre-migration client can leave an unbound token. Exercise the legacy write shape.
      await tx`insert into nett.apns_tokens (token, environment) values (${legacyToken}, 'development')`;
    });
    assert.deepEqual(await binding(legacyToken), { sign_in_session_id: null });
    const registration = { method: 'POST', status: 204, body: { token, environment: 'development' } };
    const unregister = { method: 'DELETE', status: 204 };
    await call(old.accessToken, '/v1/push-tokens', registration);
    const initialBinding = await binding(token);
    assert.ok(typeof initialBinding?.sign_in_session_id === 'string');

    // An actual second Auth sign-in without rotating the password or ending the first session.
    const link = new URL(await emailActionLink(user, `${e2eEnv.baseUrl}/auth/continue`));
    assert.ok(link.origin === api || link.origin === 'http://localhost:54321');
    const verified = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
    const current = linkTokensIn(verified.headers.get('location') ?? undefined);
    const path = `/v1/push-tokens/${token}`;
    await call(current.accessToken, `/v1/push-tokens/${legacyToken}?prior=true`, unregister);
    assert.equal(await binding(legacyToken), null, 'Recovery clears an unbound legacy token');
    await call(current.accessToken, `${path}?prior=true`, unregister);
    assert.equal(await binding(token), null, 'Recovery clears the prior bound token');
    await call(current.accessToken, '/v1/push-tokens', registration);
    const replacement = await binding(token);
    assert.ok(typeof replacement?.sign_in_session_id === 'string');
    await call(old.accessToken, path, unregister);
    assert.deepEqual(await binding(token), replacement, 'Legacy cleanup cannot remove a newer binding');
    await call(current.accessToken, `${path}?prior=true`, unregister);
    assert.deepEqual(await binding(token), replacement, 'Recovery cannot remove its current binding');
    await call(current.accessToken, path, unregister);
    assert.equal(await binding(token), null, 'Current sign-out removes its own binding');

    const signedOut = await fetch(`${api}/auth/v1/logout?scope=local`, {
      method: 'POST',
      headers: { apikey: e2eEnv.secretKey, authorization: `Bearer ${old.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(signedOut.status, 204, 'Auth could not end the prior sign-in');
    await call(old.accessToken, '/v1/me', { status: 401 });
    await call(current.accessToken, '/v1/me');
    process.stdout.write(
      'Authenticated App API passed: profile, Home, Timeline, Questions, session and mixed-client cleanup.\n',
    );
  } finally {
    try {
      await sql.end({ timeout: 5 });
    } finally {
      await deleteUser(user);
    }
  }
}

try {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : 'Authenticated App API probe failed'}\n`);
  process.exitCode = 1;
}
