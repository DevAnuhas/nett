/**
 * Routing (docs/ios/ARCHITECTURE.md §4.2): the route table is exactly the contract, both path
 * prefixes the Edge runtime may pass reach it, and method / id mismatches answer 405 / 404.
 */
import { describe, expect, it } from 'vitest';
import { ROUTES } from '../../src/endpoints.ts';
import { apiPath, matchRoute } from '../../src/routes.ts';

const ID = '5f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';

/** §4.2 plus the web-parity endpoints (docs/ios/API.md), with the audit action of each write. */
const CONTRACT: readonly [string, string, string | null][] = [
  ['GET', '/v1/home', null],
  ['GET', '/v1/me', null],
  ['PATCH', '/v1/me', 'app.update_profile'],
  ['GET', '/v1/accounts', null],
  ['POST', '/v1/accounts', 'app.create_account'],
  ['GET', '/v1/accounts/:id', null],
  ['PATCH', '/v1/accounts/:id', 'app.update_account'],
  ['POST', '/v1/accounts/:id/archive', 'app.archive_account'],
  ['POST', '/v1/accounts/:id/aliases', 'app.add_alias'],
  ['GET', '/v1/institutions', null],
  ['GET', '/v1/transactions', null],
  ['GET', '/v1/transactions/:id', null],
  ['POST', '/v1/transactions', 'app.add_transaction'],
  ['PATCH', '/v1/transactions/:id', 'app.edit_transaction'],
  ['POST', '/v1/transactions/:id/void', 'app.void_transaction'],
  ['GET', '/v1/transactions/:id/refile-preview', null],
  ['POST', '/v1/transactions/:id/refile', 'app.refile_transaction'],
  ['GET', '/v1/questions', null],
  ['GET', '/v1/questions/:id', null],
  ['POST', '/v1/questions/:id/answer', 'app.resolve_question'],
  ['POST', '/v1/questions/:id/dismiss', 'app.dismiss_question'],
  ['POST', '/v1/question-groups/answer', 'app.resolve_group'],
  ['GET', '/v1/rules', null],
  ['POST', '/v1/rules/:id/undo', 'app.undo_rule'],
  ['GET', '/v1/imports', null],
  ['POST', '/v1/imports', 'app.import_statement'],
  ['GET', '/v1/imports/:id', null],
  ['POST', '/v1/receipts', 'app.attach_receipt'],
  ['POST', '/v1/cash-counts', 'app.record_cash_count'],
  ['GET', '/v1/people', null],
  ['POST', '/v1/people/settle', 'app.settle_person'],
  ['GET', '/v1/plan', null],
  ['POST', '/v1/plan', 'app.set_plan'],
  ['GET', '/v1/spending', null],
  ['GET', '/v1/devices', null],
  ['GET', '/v1/capture', null],
  ['GET', '/v1/merchant-logos', null],
  ['GET', '/v1/recurring', null],
  ['POST', '/v1/recurring/decision', 'app.recurring_decision'],
  ['POST', '/v1/devices', 'app.create_device'],
  ['DELETE', '/v1/devices/:id', 'app.revoke_device'],
  ['POST', '/v1/push-tokens', 'app.register_push'],
  ['DELETE', '/v1/push-tokens/:token', 'app.unregister_push'],
  ['GET', '/v1/agents', null],
  ['POST', '/v1/agent-tokens', 'app.create_agent_token'],
  ['DELETE', '/v1/agent-tokens/:id', 'app.revoke_agent_token'],
  ['DELETE', '/v1/oauth-grants/:id', 'app.revoke_grant'],
  ['GET', '/v1/audit', null],
  ['GET', '/v1/workspace', null],
  ['POST', '/v1/workspace/reset', 'app.reset_workspace'],
  ['GET', '/v1/account/deletion', null],
  // Audited by the shared deletion itself (account.delete), as on the web: no app.* row around it.
  ['POST', '/v1/account/delete', 'account.delete'],
  // Nobody is signed in for it; the shared demo sign-in audits itself (app.demo_sign_in).
  ['POST', '/v1/demo/session', null],
];

describe('the route table', () => {
  it('is exactly the contract, with an app.* audit action on every write and none on reads', () => {
    const table = ROUTES.map((r) => `${r.method} ${r.pattern} ${String(r.action)}`);
    const contract = CONTRACT.map(([method, pattern, action]) => `${method} ${pattern} ${String(action)}`);
    expect(table.toSorted()).toStrictEqual(contract.toSorted());
  });

  it("runs only Delete account outside the handler's transaction, counted as a write and auditing itself", () => {
    const own = ROUTES.filter((r) => r.kind === 'own');
    expect(own.map((r) => [`${r.method} ${r.pattern}`, r.action, r.own === null])).toStrictEqual([
      ['POST /v1/account/delete', 'account.delete', false],
    ]);
    expect(ROUTES.filter((r) => r.kind !== 'own').every((r) => r.own === null)).toBe(true);
  });

  it('serves exactly one route without a sign-in: the demo session, which reads no body', () => {
    const open = ROUTES.filter((r) => r.kind === 'public');
    expect(
      open.map((r) => [`${r.method} ${r.pattern}`, r.body, r.action, r.publicRun === null]),
    ).toStrictEqual([['POST /v1/demo/session', 'none', null, false]]);
    expect(ROUTES.filter((r) => r.kind !== 'public').every((r) => r.publicRun === null)).toBe(true);
  });

  it('has no duplicate method + pattern', () => {
    const keys = ROUTES.map((r) => `${r.method} ${r.pattern}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('reads only with GET and never reads a body there', () => {
    const reads = ROUTES.filter((r) => r.kind === 'read');
    expect(reads.map((r) => r.method)).toStrictEqual(reads.map(() => 'GET'));
    expect(reads.map((r) => r.body)).toStrictEqual(reads.map(() => 'none'));
    expect(ROUTES.filter((r) => r.kind === 'write').map((r) => r.method)).not.toContain('GET');
  });

  it('takes base64 files only on imports and receipts', () => {
    const files = ROUTES.filter((r) => r.body === 'file').map((r) => `${r.method} ${r.pattern}`);
    expect(files.toSorted()).toStrictEqual(['POST /v1/imports', 'POST /v1/receipts']);
  });

  it('removes stored files after the commit only for Start over, as the web does', () => {
    const after = ROUTES.filter((r) => r.afterCommit !== null).map(
      (r) => `${r.method} ${r.pattern} ${String(r.afterCommit)}`,
    );
    expect(after).toStrictEqual(['POST /v1/workspace/reset remove_owner_files']);
  });

  it('answers 204 exactly for the routes whose result is nothing', () => {
    const empty = ROUTES.filter((r) => r.status === 204).map((r) => `${r.method} ${r.pattern}`);
    expect(empty.toSorted()).toStrictEqual(
      [
        'DELETE /v1/devices/:id',
        'POST /v1/push-tokens',
        'DELETE /v1/push-tokens/:token',
        'POST /v1/accounts/:id/archive',
        'POST /v1/accounts/:id/aliases',
        'POST /v1/transactions/:id/void',
        'POST /v1/questions/:id/dismiss',
        'DELETE /v1/agent-tokens/:id',
        'DELETE /v1/oauth-grants/:id',
        'POST /v1/recurring/decision',
      ].toSorted(),
    );
  });
});

describe('apiPath', () => {
  it.each([
    ['/app/v1/home', '/v1/home'],
    ['/v1/home', '/v1/home'],
    ['/functions/v1/app/v1/home', '/v1/home'],
    ['/app/v1/accounts/abc/', '/v1/accounts/abc'],
    ['/app/v1', '/v1'],
  ])('%s -> %s', (pathname, expected) => {
    expect(apiPath(pathname)).toBe(expected);
  });

  it.each(['/', '/app', '/app/', '/app/v2/home', '/application/v1/home', '/v10/home', '/mcp/v1/home'])(
    'refuses %s',
    (pathname) => {
      expect(apiPath(pathname)).toBeNull();
    },
  );
});

describe('matchRoute', () => {
  it('finds a static route', () => {
    const match = matchRoute(ROUTES, 'GET', '/v1/home');
    expect(match).toMatchObject({ kind: 'route', params: {} });
  });

  it('extracts a UUID path id, lower-cased', () => {
    const match = matchRoute(ROUTES, 'GET', `/v1/transactions/${ID.toUpperCase()}`);
    expect(match).toMatchObject({ kind: 'route', params: { id: ID } });
  });

  it('prefers the literal route over nothing: /v1/questions/:id/answer vs /v1/question-groups/answer', () => {
    expect(matchRoute(ROUTES, 'POST', '/v1/question-groups/answer')).toMatchObject({
      kind: 'route',
      route: { pattern: '/v1/question-groups/answer' },
    });
    expect(matchRoute(ROUTES, 'POST', `/v1/questions/${ID}/answer`)).toMatchObject({
      kind: 'route',
      route: { pattern: '/v1/questions/:id/answer' },
    });
  });

  it('finds one question by id beside its answer and dismiss routes; it only reads', () => {
    expect(matchRoute(ROUTES, 'GET', `/v1/questions/${ID}`)).toMatchObject({
      kind: 'route',
      route: { pattern: '/v1/questions/:id', kind: 'read' },
      params: { id: ID },
    });
    expect(matchRoute(ROUTES, 'POST', `/v1/questions/${ID}`)).toStrictEqual({
      kind: 'method_not_allowed',
      allow: ['GET'],
    });
    expect(matchRoute(ROUTES, 'GET', '/v1/questions/not-a-uuid')).toStrictEqual({ kind: 'not_found' });
  });

  it('treats a malformed id as not found', () => {
    expect(matchRoute(ROUTES, 'GET', '/v1/transactions/not-a-uuid')).toStrictEqual({ kind: 'not_found' });
    expect(matchRoute(ROUTES, 'DELETE', '/v1/devices/123')).toStrictEqual({ kind: 'not_found' });
  });

  it('keeps a push token path value as given (validated by the endpoint)', () => {
    expect(matchRoute(ROUTES, 'DELETE', '/v1/push-tokens/ABCDEF')).toMatchObject({
      kind: 'route',
      params: { token: 'ABCDEF' },
    });
  });

  it('answers method_not_allowed with every method the path takes', () => {
    expect(matchRoute(ROUTES, 'PUT', '/v1/me')).toStrictEqual({
      kind: 'method_not_allowed',
      allow: ['GET', 'PATCH'],
    });
    expect(matchRoute(ROUTES, 'OPTIONS', '/v1/home')).toStrictEqual({
      kind: 'method_not_allowed',
      allow: ['GET'],
    });
    expect(matchRoute(ROUTES, 'HEAD', `/v1/accounts/${ID}`)).toStrictEqual({
      kind: 'method_not_allowed',
      allow: ['GET', 'PATCH'],
    });
  });

  it('answers not_found for unknown paths and broken escapes', () => {
    expect(matchRoute(ROUTES, 'GET', '/v1/nothing')).toStrictEqual({ kind: 'not_found' });
    expect(matchRoute(ROUTES, 'GET', '/v1')).toStrictEqual({ kind: 'not_found' });
    expect(matchRoute(ROUTES, 'GET', '/v1/home/extra')).toStrictEqual({ kind: 'not_found' });
    expect(matchRoute(ROUTES, 'DELETE', '/v1/push-tokens/%E0%A4%A')).toStrictEqual({ kind: 'not_found' });
  });
});
