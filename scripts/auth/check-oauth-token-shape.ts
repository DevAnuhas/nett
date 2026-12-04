/**
 * D-111: re-confirms, against the LOCAL stack's Auth only, what tells an MCP client's OAuth access
 * token apart from a person's sign-in, and that signInClaims (the web session's and the app API's
 * check) still accepts the one and refuses the other. Run it after every Supabase CLI upgrade (the
 * CLI pins the local Auth version), with the local stack up (`bun run db:start`;
 * supabase/config.jsonc turns the OAuth server on). Hosted Auth upgrades on Supabase's schedule, so
 * this checks the nearest version we can run, not production itself.
 *
 * It creates a synthetic user and a public OAuth client, signs the user in with a password, runs the
 * authorization code flow with PKCE for the client, then deletes both, and fails if either delete
 * does. Auth keeps a deleted client's row, marked deleted: each run leaves one such row on the local
 * stack. That is accepted: the script talks only to Auth's API and has no database access, and
 * `bun run db:reset` clears the rows. It prints claims, never a token. Exits 1 when any expectation
 * fails. Any Auth URL that is not loopback is refused.
 *
 * It also confirms that Auth's own account endpoints refuse the client's token. signInClaims holds
 * only while the client cannot turn its token into a person's sign-in: setting a password or
 * registering a passkey with it would give it a token without `client_id`, which no claims check can
 * tell apart from the person's.
 *
 * Last, it signs the person out everywhere (what Settings › Sign out does) and confirms that ends the
 * client's session too: the privacy page's sentence about Sign out and connected apps rests on it.
 *
 *   env $(bunx supabase status -o env | grep -E '^(API_URL|PUBLISHABLE_KEY|SECRET_KEY)=' | tr -d '"') \
 *     bun scripts/auth/check-oauth-token-shape.ts
 */
import { signInClaims } from '../../packages/server/src/platform/sign-in-claims.ts';

type Claims = Record<string, unknown>;

interface AuthAnswer {
  status: number;
  location: string | null;
  body: Record<string, unknown>;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const REDIRECT_URI = 'http://127.0.0.1:9/callback';
/** Claims that differ between any two tokens (times, the session itself): left out of the diff. */
const PER_TOKEN = new Set(['exp', 'iat', 'session_id']);
/** Auth's error code for an OAuth client's token on an endpoint only a person's sign-in may use. */
const CLIENT_REFUSED = 'no_authorization';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/**
 * Auth endpoints that would let whoever holds the token become the person, or change how the
 * person signs in. Each must refuse an OAuth client's token. The password is never used: the
 * request is refused before it is read.
 */
const ACCOUNT_ENDPOINTS: readonly { method: Method; path: string; json?: unknown; what: string }[] = [
  { method: 'PUT', path: '/user', json: { password: `${crypto.randomUUID()}-Aa1!` }, what: 'set a password' },
  { method: 'PUT', path: '/user', json: { email: 'changed@example.com' }, what: 'change the email' },
  { method: 'POST', path: '/passkeys/registration/options', json: {}, what: 'start a passkey registration' },
  { method: 'POST', path: '/factors', json: { factor_type: 'totp' }, what: 'enroll an MFA factor' },
  {
    method: 'GET',
    path: '/user/identities/authorize?provider=github&skip_http_redirect=true',
    what: 'link another identity',
  },
  { method: 'GET', path: '/reauthenticate', what: 'ask for a reauthentication code' },
  // Refused, so the client's session survives for the refresh checks below. Were it ever allowed,
  // those checks would fail too: loud either way.
  { method: 'POST', path: '/logout', what: 'end the person’s sessions' },
];

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`set ${name} (see the usage at the top)`);
  return value;
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string' || value === '') throw new Error(`Auth's answer has no ${key}`);
  return value;
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/[=]+$/u, '');
}

/** A JWT's claims, unverified: Auth on this machine just issued it. */
function claimsOf(jwt: string): Claims {
  const payload = jwt.split('.')[1] ?? '';
  const parsed: unknown = JSON.parse(atob(payload.replaceAll('-', '+').replaceAll('_', '/')));
  if (!isRecord(parsed)) throw new Error('a token without a claims object');
  return parsed;
}

const failures: string[] = [];

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

function expectThat(ok: boolean, what: string): void {
  say(`${ok ? 'ok  ' : 'FAIL'}  ${what}`);
  if (!ok) failures.push(what);
}

function auth(apiUrl: string, publishableKey: string, secretKey: string) {
  return async (
    method: Method,
    path: string,
    opts: { bearer?: string; admin?: boolean; json?: unknown; form?: Record<string, string> } = {},
  ): Promise<AuthAnswer> => {
    const headers: Record<string, string> = { apikey: opts.admin === true ? secretKey : publishableKey };
    if (opts.admin === true) headers.authorization = `Bearer ${secretKey}`;
    if (opts.bearer !== undefined) headers.authorization = `Bearer ${opts.bearer}`;
    const init: RequestInit = { method, headers, redirect: 'manual' };
    if (opts.json !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opts.json);
    }
    if (opts.form !== undefined) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      init.body = new URLSearchParams(opts.form).toString();
    }
    const response = await fetch(`${apiUrl}/auth/v1${path}`, init);
    const raw = await response.text();
    let parsed: unknown = null;
    try {
      parsed = raw === '' ? null : JSON.parse(raw);
    } catch {
      parsed = null;
    }
    return {
      status: response.status,
      location: response.headers.get('location'),
      body: isRecord(parsed) ? parsed : {},
    };
  };
}

function printDiff(person: Claims, client: Claims): void {
  say('\nclaims that differ (person’s sign-in → OAuth client’s token):');
  const keys = new Set([...Object.keys(person), ...Object.keys(client)]);
  for (const key of keys) {
    if (PER_TOKEN.has(key)) continue;
    const before = JSON.stringify(person[key]);
    const after = JSON.stringify(client[key]);
    if (before !== after) say(`  ${key}: ${before ?? '(absent)'} → ${after ?? '(absent)'}`);
  }
  say('');
}

/**
 * Sign out (Settings) is Auth's global sign-out. The privacy page says what it does to a connected
 * app: Auth ends the app's session too, so the app can't renew its access (Nett's MCP honours the
 * access token it holds until it expires, and the connection stays in Settings).
 */
async function checkSignOutEndsClientSession(
  call: ReturnType<typeof auth>,
  personToken: string,
  clientId: string,
  clientTokens: Record<string, unknown>,
): Promise<void> {
  const signedOut = await call('POST', '/logout?scope=global', { bearer: personToken });
  expectThat(signedOut.status === 204, `the person signs out everywhere (${signedOut.status})`);
  const clientUser = await call('GET', '/user', { bearer: text(clientTokens, 'access_token') });
  expectThat(
    clientUser.status === 403 && clientUser.body.error_code === 'session_not_found',
    `Sign out everywhere ends the client's session: Auth refuses its token (${clientUser.status})`,
  );
  const clientRefreshAfter = await call('POST', '/oauth/token', {
    form: {
      grant_type: 'refresh_token',
      refresh_token: text(clientTokens, 'refresh_token'),
      client_id: clientId,
    },
  });
  expectThat(
    clientRefreshAfter.status === 400 && clientRefreshAfter.body.error_code === 'refresh_token_not_found',
    `and the client can't renew it: its refresh is refused (${clientRefreshAfter.status})`,
  );
}

async function main(): Promise<void> {
  const apiUrl = env('API_URL');
  if (!LOOPBACK.has(new URL(apiUrl).hostname)) throw new Error(`refusing ${apiUrl}: local stack only`);
  const call = auth(apiUrl, env('PUBLISHABLE_KEY'), env('SECRET_KEY'));
  const email = `oauth-shape-${crypto.randomUUID()}@example.com`;
  const password = `${crypto.randomUUID()}-Aa1!`;
  let userId: string | null = null;
  let clientId: string | null = null;
  try {
    const user = await call('POST', '/admin/users', {
      admin: true,
      json: { email, password, email_confirm: true },
    });
    userId = text(user.body, 'id');
    const signIn = await call('POST', '/token?grant_type=password', { json: { email, password } });
    const person = claimsOf(text(signIn.body, 'access_token'));

    const registered = await call('POST', '/oauth/clients/register', {
      json: {
        client_name: 'D-111 shape check',
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
    });
    clientId = text(registered.body, 'client_id');

    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = base64Url(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
    );
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      state: 'shape-check',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'openid email',
    });
    const authorize = await call('GET', `/oauth/authorize?${query.toString()}`);
    const authorizationId = new URL(authorize.location ?? 'about:blank').searchParams.get('authorization_id');
    if (authorizationId === null) {
      throw new Error(`authorize answered ${authorize.status} with no authorization_id`);
    }
    // The consent page's two steps: read the request as the signed-in person (this binds it to
    // them), then approve it.
    const personToken = text(signIn.body, 'access_token');
    await call('GET', `/oauth/authorizations/${authorizationId}`, { bearer: personToken });
    const consent = await call('POST', `/oauth/authorizations/${authorizationId}/consent`, {
      bearer: personToken,
      json: { action: 'approve' },
    });
    const code = new URL(text(consent.body, 'redirect_url')).searchParams.get('code');
    if (code === null) throw new Error('the consent redirect carries no code');
    const issued = await call('POST', '/oauth/token', {
      form: {
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
      },
    });
    const client = claimsOf(text(issued.body, 'access_token'));
    printDiff(person, client);

    expectThat(signInClaims(person).ok, 'a person’s sign-in passes signInClaims');
    expectThat(client.client_id === clientId, 'the OAuth client’s token carries client_id = the client');
    expectThat(
      person.iss === client.iss && person.aud === client.aud && person.role === client.role,
      'issuer, audience and role are the same as a sign-in’s (only the claims check tells them apart)',
    );
    expectThat(typeof client.session_id === 'string', 'the OAuth client’s token names a session');
    expectThat(!signInClaims(client).ok, 'signInClaims refuses the OAuth client’s token');
    const idToken = issued.body.id_token;
    // The scope asks for openid, so a missing id_token is a change in Auth, not a pass.
    expectThat(typeof idToken === 'string', 'the token response carries an id_token (scope openid)');
    if (typeof idToken === 'string') {
      expectThat(!signInClaims(claimsOf(idToken)).ok, 'signInClaims refuses its id_token');
    }

    const clientToken = text(issued.body, 'access_token');
    const userAnswer = await call('GET', '/user', { bearer: clientToken });
    expectThat(
      userAnswer.status === 200,
      `Auth's /user answers for the client's token (${userAnswer.status}): the email-link Continue must not trust /user alone`,
    );
    // Control: the person's own token may start a passkey registration (only a challenge is made).
    const personOptions = await call('POST', '/passkeys/registration/options', {
      bearer: personToken,
      json: {},
    });
    expectThat(
      personOptions.status === 200,
      `the person's own token may start a passkey registration (${personOptions.status})`,
    );
    const answers = await Promise.all(
      ACCOUNT_ENDPOINTS.map(async (endpoint) => ({
        endpoint,
        answer: await call(endpoint.method, endpoint.path, { bearer: clientToken, json: endpoint.json }),
      })),
    );
    for (const { endpoint, answer } of answers) {
      expectThat(
        answer.status === 403 && answer.body.error_code === CLIENT_REFUSED,
        `the client's token cannot ${endpoint.what}: ${endpoint.method} ${endpoint.path.split('?')[0]} (${answer.status})`,
      );
    }

    const refreshToken = text(issued.body, 'refresh_token');
    const webRefresh = await call('POST', '/token?grant_type=refresh_token', {
      json: { refresh_token: refreshToken },
    });
    expectThat(
      webRefresh.status >= 400 && webRefresh.status < 500,
      `the web’s refresh refuses the client’s refresh token (${webRefresh.status})`,
    );
    const clientRefresh = await call('POST', '/oauth/token', {
      form: { grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId },
    });
    const refreshed = claimsOf(text(clientRefresh.body, 'access_token'));
    expectThat(refreshed.client_id === clientId, 'the client’s own refresh keeps client_id');

    await checkSignOutEndsClientSession(call, personToken, clientId, clientRefresh.body);
  } finally {
    // A cleanup that fails leaves a synthetic user or client behind: that fails the run too.
    if (clientId !== null) {
      const removed = await call('DELETE', `/admin/oauth/clients/${clientId}`, { admin: true });
      expectThat(isSuccess(removed.status), `cleanup: the OAuth client is deleted (${removed.status})`);
    }
    if (userId !== null) {
      const removed = await call('DELETE', `/admin/users/${userId}`, { admin: true });
      expectThat(isSuccess(removed.status), `cleanup: the synthetic user is deleted (${removed.status})`);
    }
  }
  if (failures.length > 0) {
    process.stderr.write(
      `\n${failures.length} expectation(s) failed: update D-111 and signInClaims before relying on them.\n`,
    );
    process.exitCode = 1;
  }
}

// oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
await main();
