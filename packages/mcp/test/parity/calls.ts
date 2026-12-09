/**
 * Parity: every tools/call takes callTool's path over HTTP (docs/mcp-server.md §2), with the cases
 * of test/cases.ts and the audit rows callTool writes: every tool's good input answers its documented
 * shape, every bad input is an audited invalid_input (preview_bank_feed's unaudited, ARCHITECTURE.md
 * §9), an unknown tool is audited, and a read token is denied a write tool before its input is
 * checked.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentToken } from '@nett/server/access.ts';
import type { ToolName } from '../../src/schemas.ts';
import { TOOL_NAMES } from '../../src/tools.ts';
import { asUser, createTestUser, deleteTestUsers } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import { CASES } from '../cases.ts';
import { EXPECTED_KEYS } from '../expected-keys.ts';
import type { McpHost } from './host.ts';
import { WRITE_TOOLS, auditActions, hostKit, setupKeys } from './kit.ts';
import type { Keys } from './kit.ts';

/** The tool's good input first, then each of its bad ones, as calls. */
function everyInput(name: ToolName): { name: ToolName; args: unknown }[] {
  return [CASES[name].good[0], ...CASES[name].bad].map((args) => ({ name, args }));
}

export function describeCallParity(host: McpHost): void {
  const kit = hostKit(host);

  describe(`every tools/call on ${host.name} takes callTool's path`, () => {
    let keys: Keys;
    let user: TestUser;

    beforeAll(async () => {
      keys = await setupKeys(host);
      user = await createTestUser('mcp-parity-calls');
    });

    afterAll(async () => {
      await deleteTestUsers(user);
    });

    async function agent(scope: 'read' | 'read_write') {
      return asUser(user, async (ctx) => createAgentToken(ctx, { name: `Parity ${scope}`, scope }));
    }

    it("answers every tool's good input with its documented top-level shape", async () => {
      const handler = host.handler(keys.options);
      const { token } = await agent('read_write');
      const answers = await Promise.all(
        TOOL_NAMES.map(async (name) => {
          const answer = await kit.toolText(handler, token, { name, args: CASES[name].good[0] });
          return [
            name,
            { isError: answer.isError, keys: Object.keys(answer.structured).toSorted() },
          ] as const;
        }),
      );
      expect(Object.fromEntries(answers)).toStrictEqual(
        Object.fromEntries(
          TOOL_NAMES.map((name) => [name, { isError: false, keys: EXPECTED_KEYS[name].toSorted() }]),
        ),
      );
    });

    it('refuses every bad input as invalid_input, audited for every tool but preview_bank_feed', async () => {
      const handler = host.handler(keys.options);
      const { token, item } = await agent('read_write');
      const bad = TOOL_NAMES.flatMap((name) => CASES[name].bad.map((args) => ({ name, args })));
      const texts = await Promise.all(
        bad.map(async (c) => {
          const { text } = await kit.toolText(handler, token, c);
          return text.startsWith('Error (invalid_input)');
        }),
      );
      expect(texts).toStrictEqual(bad.map(() => true));
      const expected = bad
        .filter((c) => c.name !== 'preview_bank_feed')
        .map((c) => `mcp.${c.name}:error`)
        .toSorted();
      await expect(auditActions(user, item.id).then((rows) => rows.toSorted())).resolves.toStrictEqual(
        expected,
      );
    });

    it('audits an unknown tool and names the tools there are', async () => {
      const handler = host.handler(keys.options);
      const { token, item } = await agent('read_write');
      const answer = await kit.toolText(handler, token, { name: 'delete_everything', args: {} });
      expect([
        answer.isError,
        answer.text.startsWith('Error (not_found): unknown tool "delete_everything"'),
      ]).toStrictEqual([true, true]);
      await expect(auditActions(user, item.id)).resolves.toStrictEqual(['mcp.unknown_tool:error']);
    });

    it('denies every write tool to a read token before its input is checked, and audits each denial', async () => {
      const handler = host.handler(keys.options);
      const { token, item } = await agent('read');
      const attempts = WRITE_TOOLS.flatMap((name) => everyInput(name));
      const texts = await Promise.all(
        attempts.map(async (c) => {
          const { text } = await kit.toolText(handler, token, c);
          return text.startsWith('Error (permission_denied)');
        }),
      );
      expect(texts).toStrictEqual(attempts.map(() => true));
      await expect(auditActions(user, item.id).then((rows) => rows.toSorted())).resolves.toStrictEqual(
        attempts.map((c) => `mcp.${c.name}:denied`).toSorted(),
      );
    });
  });
}
