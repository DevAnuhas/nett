/**
 * Review-23: PR #28's release delta (311190e..4574031). Refile is switched off by a route flag, a
 * body nested past MAX_BODY_DEPTH is refused as input, and MCP set_plan lower-cases its ids.
 *
 * - Switch: every path that reaches a refile route (trailing slash, encoded or empty segments, an
 *   upper-case id, the `/functions/v1/app` prefix, a broken body, a missing query) answers the
 *   409 before any body is read, writes nothing and leaves no audit row; other methods are 405,
 *   another spelling is 404, no token is 401 (auth runs first).
 * - Depth: deep objects, mixed arrays and objects, the 5 MB file route and a wide body are 4xx,
 *   never a 500; a body exactly at the cap is still served.
 * - set_plan through MCP: upper-case person and category ids resolve and are stored lower-case.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { callTool, AgentPrincipal } from '@nett/mcp/call.ts';
import { deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { MAX_BODY_DEPTH } from '../../src/ids.ts';
import { appApi, auditRows, errorCode, field, items, readReply, text, tickingClock } from './kit.ts';
import type { Api, Reply } from './kit.ts';
import { API_START, seedLightUser, seedRichUser } from './seed.ts';
import type { Seeded } from './seed.ts';

interface Setup {
  seeded: Seeded;
  api: Api;
}

const OFF = "409 conflict Change category isn't available yet.";
const TOO_DEEP = '400 invalid_input The body is nested too deeply.';

function ref(s: Setup, name: string): string {
  const value = s.seeded.refs[name];
  if (value === undefined) throw new Error(`no ref ${name}`);
  return value;
}

/** `status code message` of a reply, for one-line comparisons. */
function said(reply: Reply): string {
  const message = field(reply, 'error', 'message');
  return `${reply.status} ${errorCode(reply)}${typeof message === 'string' ? ` ${message}` : ''}`.trim();
}

async function addSpend(s: Setup, description: string, category: string): Promise<string> {
  const added = await s.api.call(s.seeded.user, 'POST', '/v1/transactions', {
    body: {
      amount: { minor: 90_000, currency: 'LKR' },
      direction: 'out',
      description,
      categoryId: ref(s, category),
    },
  });
  if (added.status !== 200) throw new Error(`setup: add failed (${added.status})`);
  return text(added, 'id');
}

async function ruleCount(user: TestUser): Promise<number> {
  const [row] = await testSql()<{ n: number }[]>`
    select count(*)::int as n from nett.rules where owner_id = ${user.userId}`;
  return row?.n ?? 0;
}

async function categoryNames(s: Setup, transactionId: string): Promise<string[]> {
  const detail = await s.api.call(s.seeded.user, 'GET', `/v1/transactions/${transactionId}`);
  return items(detail, 'lines')
    .filter((l) => field(l, 'accountKind') === 'expense')
    .map((l) => text(l, 'accountName'));
}

/** `depth` levels of `open`…`close` around `inner` (e.g. `{"a":` and `}`). */
function nest(depth: number, open: string, close: string, inner = 'null'): string {
  return `${open.repeat(depth)}${inner}${close.repeat(depth)}`;
}

/** An add_transaction body with `extra` (ignored by its schema) set to `extraJson`. */
function spendWith(extraJson: string): string {
  return `{"amount":{"minor":1200,"currency":"LKR"},"direction":"out","description":"Sample deep","extra":${extraJson}}`;
}

describe('review-23: the release switch, the depth cap and set_plan ids', () => {
  const users: TestUser[] = [];

  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string, rich = false): Promise<Setup> {
    const seeded = rich ? await seedRichUser(label) : await seedLightUser(label);
    users.push(seeded.user);
    // The Edge function's options: no features turned on.
    return { seeded, api: await appApi({ now: tickingClock(API_START) }) };
  }

  it('no path reaches refile while it is off: 409 before the body, nothing written, no audit row', async () => {
    const s = await setup('review23-switch-paths');
    const { user } = s.seeded;
    const id = await addSpend(s, 'Sample switch', 'category:eating-out');
    const groceries = ref(s, 'category:groceries');
    const rulesBefore = await ruleCount(user);
    const post = async (path: string): Promise<Reply> =>
      s.api.call(user, 'POST', path, { body: { categoryId: groceries } });
    const postRaw = async (raw: string, contentType?: string | null): Promise<Reply> =>
      s.api.call(user, 'POST', `/v1/transactions/${id}/refile`, { raw, contentType });
    const token = await s.api.jwt.token(user.userId, { email: user.email }, { expiresIn: '1h' });
    const viaFunctionsPrefix = await readReply(
      await s.api.handler(
        new Request(`http://localhost/functions/v1/app/v1/transactions/${id}/refile`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ categoryId: groceries }),
        }),
      ),
    );
    const replies = {
      plain: await post(`/v1/transactions/${id}/refile`),
      trailingSlash: await post(`/v1/transactions/${id}/refile/`),
      upperCaseId: await post(`/v1/transactions/${id.toUpperCase()}/refile`),
      encodedSegment: await post(`/v1/transactions/${id}/%72efile`),
      emptySegments: await post(`/v1//transactions/${id}//refile`),
      functionsPrefix: viaFunctionsPrefix,
      noContentType: await postRaw('categoryId', null),
      brokenJson: await postRaw('{"categoryId":'),
      arrayBody: await postRaw('[]'),
      deepBody: await postRaw(nest(20_000, '[', ']')),
      previewNoQuery: await s.api.call(user, 'GET', `/v1/transactions/${id}/refile-preview`),
      previewUpper: await s.api.call(user, 'GET', `/v1/transactions/${id.toUpperCase()}/refile-preview/`, {
        query: { categoryId: groceries.toUpperCase() },
      }),
      head: await s.api.call(user, 'HEAD', `/v1/transactions/${id}/refile`),
      options: await s.api.call(user, 'OPTIONS', `/v1/transactions/${id}/refile`),
      put: await s.api.call(user, 'PUT', `/v1/transactions/${id}/refile`, {
        body: { categoryId: groceries },
      }),
      get: await s.api.call(user, 'GET', `/v1/transactions/${id}/refile`),
      headPreview: await s.api.call(user, 'HEAD', `/v1/transactions/${id}/refile-preview`),
      upperSegment: await post(`/v1/transactions/${id}/REFILE`),
    };
    const anonymous = await s.api.call(null, 'POST', `/v1/transactions/${id}/refile`, {
      body: { categoryId: groceries },
    });
    const actions = await auditRows(user, (row) => row.action);
    expect({
      replies: Object.fromEntries(Object.entries(replies).map(([k, r]) => [k, said(r)])),
      categories: await categoryNames(s, id),
      rules: await ruleCount(user),
      noToken: `${anonymous.status} ${errorCode(anonymous)}`,
      refileAudit: actions.filter((a) => a.includes('refile')),
    }).toStrictEqual({
      replies: {
        plain: OFF,
        trailingSlash: OFF,
        upperCaseId: OFF,
        encodedSegment: OFF,
        emptySegments: OFF,
        functionsPrefix: OFF,
        noContentType: OFF,
        brokenJson: OFF,
        arrayBody: OFF,
        deepBody: OFF,
        previewNoQuery: OFF,
        previewUpper: OFF,
        head: '405 method_not_allowed Use POST here.',
        options: '405 method_not_allowed Use POST here.',
        put: '405 method_not_allowed Use POST here.',
        get: '405 method_not_allowed Use POST here.',
        headPreview: '405 method_not_allowed Use GET here.',
        upperSegment: '404 not_found Not found.',
      },
      categories: ['Eating out'],
      rules: rulesBefore,
      noToken: '401 unauthorized',
      refileAudit: [],
    });
  });

  it('a body past the depth cap is a 400 on every shape and route, one at the cap is served', async () => {
    const s = await setup('review23-depth');
    const { user } = s.seeded;
    const spend = async (raw: string): Promise<Reply> =>
      s.api.call(user, 'POST', '/v1/transactions', { raw });
    // `extra` sits at depth 1, so MAX_BODY_DEPTH - 1 levels inside it reach the deepest allowed value.
    const deepest = MAX_BODY_DEPTH - 1;
    const wide = `[${Array.from({ length: 1000 }, (_, i) => `{"id":"5F0C1A2B-3C4D-4E5F-8A9B-${String(i).padStart(12, '0')}"}`).join(',')}]`;
    const fileBody = `{"mimeType":"image/png","contentBase64":"iVBORw0KGgo=","accountId":"${ref(s, 'account:cash')}","extra":${nest(1_500_000, '[', ']')}}`;
    const replies = {
      deepArrays: await spend(spendWith(nest(30_000, '[', ']'))),
      deepObjects: await spend(spendWith(nest(9000, '{"a":', '}'))),
      deepIdKeys: await spend(spendWith(nest(3000, '{"categoryIds":[', ']}'))),
      deepMixed: await spend(spendWith(nest(5000, '[{"x":', '}]'))),
      deepObjectsAtCap: await spend(spendWith(nest(deepest + 1, '{"a":', '}'))),
      atCap: await spend(spendWith(nest(deepest, '[', ']'))),
      atCapObjects: await spend(spendWith(nest(deepest, '{"a":', '}'))),
      wideIds: await spend(spendWith(wide)),
      fileRouteDeep: await s.api.call(user, 'POST', '/v1/receipts', { raw: fileBody }),
    };
    expect(Object.fromEntries(Object.entries(replies).map(([k, r]) => [k, said(r)]))).toStrictEqual({
      deepArrays: TOO_DEEP,
      deepObjects: TOO_DEEP,
      deepIdKeys: TOO_DEEP,
      deepMixed: TOO_DEEP,
      deepObjectsAtCap: TOO_DEEP,
      atCap: '200',
      atCapObjects: '200',
      wideIds: '200',
      fileRouteDeep: TOO_DEEP,
    });
  });

  it('set_plan through MCP resolves upper-case ids and stores them lower-case', async () => {
    const s = await setup('review23-set-plan', true);
    const { user } = s.seeded;
    const principal = new AgentPrincipal(
      { type: 'agent_token', userId: user.userId, id: crypto.randomUUID(), label: 'Review agent' },
      'read_write',
    );
    const ama = ref(s, 'person:ama');
    const groceries = ref(s, 'category:groceries');
    const result = await callTool({ sql: testSql(), now: () => API_START }, principal, 'set_plan', {
      section: 'shared_bill',
      template: {
        name: 'Sample telco',
        matchPattern: 'SAMPLE TELCO',
        accountId: ref(s, 'account:combank').toUpperCase(),
        myCategoryId: groceries.toUpperCase(),
        myWeight: 1,
        shares: [{ personId: ama.toUpperCase(), weight: 1 }],
      },
    });
    const [row] = await testSql()<{ shares: unknown; my_category: string }[]>`
      select shares, my_category_account_id::text as my_category from nett.shared_bill_templates
      where owner_id = ${user.userId} and match_pattern = 'SAMPLE TELCO'`;
    expect({
      isError: result.isError === true,
      shares: row?.shares,
      myCategory: row?.my_category,
    }).toStrictEqual({
      isError: false,
      shares: [{ person_account_id: ama, weight: 1 }],
      myCategory: groceries,
    });
  });
});
