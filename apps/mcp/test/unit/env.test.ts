/** apps/mcp's environment (src/env.ts): what it requires, what it reads as unset, what it refuses. */
import { describe, expect, it } from 'vitest';
import {
  BILLING_SWITCH_WARNING,
  envWarnings,
  isResourceUrl,
  isRuntimeDatabaseUrl,
  parseMcpEnv,
} from '../../src/env.ts';

const SECRET = 'synthetic-secret-value-0000';

const VALID = {
  NETT_DB_URL: `postgresql://nett_app.abcdefghijklmnop:${SECRET}@aws-0-ap-south-1.pooler.supabase.com:6543/postgres`,
  SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co',
  NETT_APP_URL: 'https://app.nettsavings.test',
  NETT_MCP_URL: 'https://mcp.nettsavings.test/mcp',
} as const;

/** The error parseMcpEnv throws for `source`, as text. */
function refusal(source: Record<string, string | undefined>): string {
  try {
    parseMcpEnv(source);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'accepted';
}

describe('parseMcpEnv', () => {
  it('reads the required variables, with the optional ones unset', () => {
    expect(parseMcpEnv(VALID)).toStrictEqual({ ...VALID, NETT_BILLING_ENFORCE: false });
  });

  it('reads every optional variable when set, trimmed', () => {
    const env = parseMcpEnv({
      ...VALID,
      NETT_PUBLIC_SUPABASE_URL: ' http://127.0.0.1:54321 ',
      SUPABASE_SECRET_KEY: ` ${SECRET} `,
      OPENAI_API_KEY: SECRET,
    });
    expect([env.NETT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, env.OPENAI_API_KEY]).toStrictEqual([
      'http://127.0.0.1:54321',
      SECRET,
      SECRET,
    ]);
  });

  it('reads an empty or blank value as unset', () => {
    const env = parseMcpEnv({ ...VALID, OPENAI_API_KEY: '', SUPABASE_SECRET_KEY: '   ' });
    expect([env.OPENAI_API_KEY, env.SUPABASE_SECRET_KEY]).toStrictEqual([undefined, undefined]);
  });

  it('enforces the subscription only when NETT_BILLING_ENFORCE is exactly on, as the function does', () => {
    expect(
      [undefined, '', 'on', ' on ', 'ON', 'true', 'yes'].map(
        (value) => parseMcpEnv({ ...VALID, NETT_BILLING_ENFORCE: value }).NETT_BILLING_ENFORCE,
      ),
    ).toStrictEqual([false, false, true, true, false, false, false]);
  });

  it('warns, as the function does, only when the billing switch is set to something other than on', () => {
    expect(
      [undefined, '', '  ', 'on', ' on ', 'ON', 'true', 'off'].map((value) =>
        envWarnings({ ...VALID, NETT_BILLING_ENFORCE: value }),
      ),
    ).toStrictEqual([
      [],
      [],
      [],
      [],
      [],
      [BILLING_SWITCH_WARNING],
      [BILLING_SWITCH_WARNING],
      [BILLING_SWITCH_WARNING],
    ]);
  });

  it("names the billing switch in its warning, never the switch's value", () => {
    const [warning] = envWarnings({ ...VALID, NETT_BILLING_ENFORCE: SECRET });
    expect([warning?.includes('NETT_BILLING_ENFORCE'), warning?.includes(SECRET)]).toStrictEqual([
      true,
      false,
    ]);
  });

  it('names every missing required variable, sorted', () => {
    expect(refusal({})).toBe(
      'apps/mcp environment: missing or invalid NETT_APP_URL, NETT_DB_URL, NETT_MCP_URL, SUPABASE_URL',
    );
  });

  it('refuses URLs that are not http(s), naming the variable', () => {
    expect([
      refusal({ ...VALID, NETT_MCP_URL: 'mcp.nettsavings.test/mcp' }),
      refusal({ ...VALID, NETT_APP_URL: 'ftp://app.nettsavings.test' }),
      refusal({ ...VALID, NETT_PUBLIC_SUPABASE_URL: 'not a url' }),
    ]).toStrictEqual([
      'apps/mcp environment: missing or invalid NETT_MCP_URL',
      'apps/mcp environment: missing or invalid NETT_APP_URL',
      'apps/mcp environment: missing or invalid NETT_PUBLIC_SUPABASE_URL',
    ]);
  });

  it('never puts a value in its message', () => {
    const message = refusal({
      ...VALID,
      NETT_DB_URL: `postgresql://postgres:${SECRET}@db.abcdefghijklmnop.supabase.co:5432/postgres`,
    });
    expect([message, message.includes(SECRET)]).toStrictEqual([
      'apps/mcp environment: missing or invalid NETT_DB_URL',
      false,
    ]);
  });
});

describe('isRuntimeDatabaseUrl', () => {
  it.each([
    [
      'the runtime role through the pooler',
      'postgresql://nett_app.abcdefghijklmnop:pw@pooler.example.test:6543/postgres',
    ],
    ['the runtime role directly', 'postgres://nett_app:pw@db.example.test:5432/postgres'],
    ['any role on a local stack', 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'],
    ['localhost by name', 'postgresql://postgres:postgres@localhost:54322/postgres'],
  ])('accepts %s', (_what, url) => {
    expect(isRuntimeDatabaseUrl(url)).toBe(true);
  });

  it.each([
    ['the postgres superuser on a remote host', 'postgresql://postgres:pw@db.example.test:5432/postgres'],
    [
      'the superuser through the pooler',
      'postgresql://postgres.abcdefghijklmnop:pw@pooler.example.test:6543/postgres',
    ],
    [
      'a role that only starts like the runtime role',
      'postgresql://nett_app_admin:pw@db.example.test:5432/postgres',
    ],
    [
      'a pooler user with an odd project ref',
      'postgresql://nett_app.ABC-DEF:pw@pooler.example.test:6543/postgres',
    ],
    ['another protocol', 'mysql://nett_app:pw@db.example.test:3306/nett'],
    ['text that is not a URL', 'nett_app'],
  ])('refuses %s', (_what, url) => {
    expect(isRuntimeDatabaseUrl(url)).toBe(false);
  });
});

describe('isResourceUrl', () => {
  it.each([
    ['the production endpoint', 'https://mcp.nettsavings.com/mcp'],
    ['http on a local stack', 'http://127.0.0.1:3001/mcp'],
    ['http on localhost', 'http://localhost:3001/mcp'],
  ])('accepts %s', (_what, url) => {
    expect(isResourceUrl(url)).toBe(true);
  });

  it.each([
    ['http to another host', 'http://mcp.nettsavings.com/mcp'],
    ['the host without the path', 'https://mcp.nettsavings.com'],
    ['the root path', 'https://mcp.nettsavings.com/'],
    ['a trailing slash', 'https://mcp.nettsavings.com/mcp/'],
    ['a path that only ends in /mcp', 'https://mcp.nettsavings.com/v1/mcp'],
    ['a query', 'https://mcp.nettsavings.com/mcp?x=1'],
    ['a fragment', 'https://mcp.nettsavings.com/mcp#x'],
    ['another protocol', 'ftp://mcp.nettsavings.com/mcp'],
    ['text that is not a URL', 'mcp.nettsavings.com/mcp'],
  ])('refuses %s', (_what, url) => {
    expect(isResourceUrl(url)).toBe(false);
  });

  it('is what NETT_MCP_URL must be', () => {
    expect(refusal({ ...VALID, NETT_MCP_URL: 'https://mcp.nettsavings.test/' })).toBe(
      'apps/mcp environment: missing or invalid NETT_MCP_URL',
    );
  });
});
