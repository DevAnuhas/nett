/** The handler's options from the environment (src/handler.ts), as the Supabase function builds its own. */
import { afterAll, describe, expect, it } from 'vitest';
import { createDb } from '@nett/server';
import { handlerOptions } from '../../src/handler.ts';
import { parseMcpEnv } from '../../src/env.ts';

const BASE = {
  NETT_DB_URL: 'postgresql://postgres:postgres@127.0.0.1:1/postgres',
  SUPABASE_URL: 'https://abcdefghijklmnop.supabase.co/',
  NETT_APP_URL: 'https://app.nettsavings.test',
  NETT_MCP_URL: 'https://mcp.nettsavings.test/mcp',
};

describe('handlerOptions', () => {
  // A pool that never connects: nothing here runs a query.
  const sql = createDb(BASE.NETT_DB_URL, { max: 1 });

  afterAll(async () => {
    await sql.end({ timeout: 0 });
  });

  it('names this host as the resource and Supabase Auth as the authorization server', () => {
    const options = handlerOptions(parseMcpEnv(BASE), sql);
    expect({
      sql: options.sql === sql,
      resourceUrl: options.resourceUrl,
      authorizationServer: options.authorizationServer,
      issuer: options.oauth?.issuer,
      audience: options.oauth?.audience,
      appUrl: options.appUrl,
      aiPorts: options.aiPorts,
      requireSubscription: options.requireSubscription,
    }).toStrictEqual({
      sql: true,
      resourceUrl: 'https://mcp.nettsavings.test/mcp',
      authorizationServer: 'https://abcdefghijklmnop.supabase.co/auth/v1',
      issuer: 'https://abcdefghijklmnop.supabase.co/auth/v1',
      audience: 'authenticated',
      appUrl: 'https://app.nettsavings.test',
      aiPorts: null,
      requireSubscription: false,
    });
  });

  it('takes the issuer from the public Supabase URL when it differs, as on a local stack', () => {
    const options = handlerOptions(
      parseMcpEnv({
        ...BASE,
        SUPABASE_URL: 'http://kong:8000',
        NETT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321//',
      }),
      sql,
    );
    expect([options.authorizationServer, options.oauth?.issuer]).toStrictEqual([
      'http://127.0.0.1:54321/auth/v1',
      'http://127.0.0.1:54321/auth/v1',
    ]);
  });

  it('checks the subscription on every tool call when NETT_BILLING_ENFORCE is on', () => {
    const options = handlerOptions(parseMcpEnv({ ...BASE, NETT_BILLING_ENFORCE: 'on' }), sql);
    expect(options.requireSubscription).toBe(true);
  });

  it('pauses the AI for a person without a subscription only when the model is set and the switch is on', () => {
    const KEY = 'synthetic-model-key-0000';
    const portsWith = (enforce?: string) =>
      handlerOptions(parseMcpEnv({ ...BASE, OPENAI_API_KEY: KEY, NETT_BILLING_ENFORCE: enforce }), sql)
        .aiPorts;
    const noModel = handlerOptions(parseMcpEnv({ ...BASE, NETT_BILLING_ENFORCE: 'on' }), sql).aiPorts;
    expect(portsWith('on')).toHaveProperty('requireSubscription', true);
    expect(portsWith()).not.toHaveProperty('requireSubscription', true);
    expect(noModel).toBeNull();
  });
});
