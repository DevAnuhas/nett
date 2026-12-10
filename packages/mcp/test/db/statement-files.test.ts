// oxlint-disable import/max-dependencies -- one file proves what agents can do with PDFs, so it gathers the server kit, the PDF fixtures and the MCP call
/**
 * PDFs through MCP (docs/learned-formats.md §7.3, §8.4, D-135): an agent never learns and never
 * takes a password. Without a saved PDF layout a PDF fails exactly as today and is never opened;
 * with one, the next month is read by code alone; a locked PDF is refused with words even then;
 * and the PDF function out of reach is an error the agent can retry, audited by its code. Learning
 * runs under the real switch (off): the layout is learned first through the server's entry with
 * its seams. Each test makes its own user; synthetic statements only.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { readPdfStatementTable } from '@nett/core/formats/read-pdf.ts';
import { billing } from '@nett/server';
import { submitStatement } from '@nett/server/formats/submit.ts';
import { LOCKED_FOR_AGENTS } from '@nett/server/formats/upload.ts';
import type { PdfReader } from '@nett/server/formats/upload.ts';
import { PdfReaderUnavailableError } from '@nett/server/platform/statement-files-client.ts';
import { AgentPrincipal, callTool } from '../../src/call.ts';
import type { ToolResult } from '../../src/call.ts';
import { createTestUser, deleteTestUsers, testSql } from '../../../server/test/db/helpers.ts';
import type { TestUser } from '../../../server/test/db/helpers.ts';
import {
  ACCOUNT,
  createBank,
  deps,
  NOW,
  scripted,
  UNSUPPORTED_MESSAGE,
} from '../../../server/test/db/formats/learn-kit.ts';
import {
  NOVEMBER,
  OCTOBER,
  STATEMENT_PDF_LAYOUT,
  statementPdf,
} from '../../../core/test/formats/support/statement-pdfs.ts';

const PASSWORD = 'Sample-Pass-2026';

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCodePoint(b);
  return btoa(binary);
}

interface Reads {
  read: PdfReader;
  count: () => number;
}

function reader(): Reads {
  let opened = 0;
  return {
    read: async (bytes, opts) => {
      opened += 1;
      return readPdfStatementTable(bytes, opts);
    },
    count: () => opened,
  };
}

function agent(user: TestUser): AgentPrincipal {
  return new AgentPrincipal(
    { type: 'agent_token', userId: user.userId, id: crypto.randomUUID(), label: 'Test agent' },
    'read_write',
  );
}

async function importAsAgent(
  user: TestUser,
  bytes: Uint8Array,
  readPdf: PdfReader,
  extra: Record<string, unknown> = {},
): Promise<ToolResult> {
  return callTool({ sql: testSql(), readPdf, now: () => NOW }, agent(user), 'import_statement', {
    fileName: 'statement.pdf',
    contentBase64: base64(bytes),
    ...extra,
  });
}

/** What the agent's import ended as: its status and, when refused, the words. */
function outcome(result: ToolResult): unknown {
  const imported: unknown = result.structuredContent?.import;
  if (typeof imported !== 'object' || imported === null) return result.structuredContent;
  const status: unknown = Reflect.get(imported, 'status');
  const heldReason: unknown = Reflect.get(imported, 'heldReason');
  return { status, heldReason };
}

async function auditOf(user: TestUser): Promise<unknown[][]> {
  const rows = await testSql()<{ action: string; outcome: string; detail: Record<string, unknown> }[]>`
    select action, outcome, detail from nett.audit_log
    where owner_id = ${user.userId} and actor_type = 'agent_token' order by id`;
  return [...rows].map((r) => [r.action, r.outcome, r.detail]);
}

describe('statement PDFs through MCP', () => {
  const users: TestUser[] = [];
  afterAll(async () => {
    await deleteTestUsers(...users);
  });

  async function setup(label: string, learned: boolean): Promise<TestUser> {
    const user = await createTestUser(label);
    users.push(user);
    const bank = await createBank(user, {
      name: 'Sample savings',
      bankCode: 'samplebank',
      aliases: [{ kind: 'account_number', value: ACCOUNT }],
    });
    if (!learned) return user;
    const model = scripted(STATEMENT_PDF_LAYOUT);
    const actor = { type: 'web', userId: user.userId } as const;
    const first = await submitStatement(testSql(), actor, model.ports, {
      input: {
        fileName: 'october.pdf',
        bytes: statementPdf(OCTOBER),
        mimeType: 'application/pdf',
        accountId: bank,
        via: 'test',
        learn: {},
        now: NOW,
      },
      deps: {
        readPdf: reader().read,
        interactive: true,
        importAudit: { action: 'test.import_statement' },
        learn: {
          caller: { actor, audit: { action: 'web.learn_statement_format' } },
          deps: deps(model.steps),
        },
        on: () => true,
      },
    });
    if (first.kind !== 'imported' || first.result.status !== 'reconciled') {
      throw new Error(`the layout wasn't learned: ${JSON.stringify(first)}`);
    }
    return user;
  }

  it('refuses a PDF to a person without access while the subscription is enforced, before reading it', async () => {
    // The subscription check comes before every tool, import_statement (which runs outside a
    // transaction) included: no PDF reaches the PDF function for someone without access. The layout
    // is saved, so the file would be read if the check came after the read.
    const user = await setup('mcp-pdf-billing', true);
    const reads = reader();
    const result = await callTool(
      { sql: testSql(), readPdf: reads.read, now: () => NOW, requireSubscription: true },
      agent(user),
      'import_statement',
      { fileName: 'statement.pdf', contentBase64: base64(statementPdf(NOVEMBER)) },
    );
    expect([result.isError, result.structuredContent]).toStrictEqual([
      true,
      { error: { code: 'subscription_required', message: billing.SUBSCRIPTION_REQUIRED_MESSAGE } },
    ]);
    expect(reads.count()).toBe(0);
  });

  it('fails a PDF exactly as today without a saved PDF layout, never opening it', async () => {
    const user = await setup('mcp-pdf-today', false);
    const reads = reader();
    const result = await importAsAgent(user, statementPdf(OCTOBER), reads.read);
    expect(outcome(result)).toStrictEqual({
      status: 'failed',
      heldReason: { kind: 'unsupported', message: UNSUPPORTED_MESSAGE },
    });
    expect(reads.count()).toBe(0);
  });

  it('reads the next month by code alone with a saved PDF layout', async () => {
    const user = await setup('mcp-pdf-layout', true);
    const reads = reader();
    const result = await importAsAgent(user, statementPdf(NOVEMBER), reads.read);
    expect(outcome(result)).toMatchObject({ status: 'reconciled' });
    expect(reads.count()).toBe(1);
  });

  it('refuses a locked PDF with words, even sent with a password, and keeps the password nowhere', async () => {
    const user = await setup('mcp-pdf-locked', true);
    const locked = statementPdf(NOVEMBER, { encrypt: { method: 'aes-256', userPassword: PASSWORD } });
    const result = await importAsAgent(user, locked, reader().read, { password: PASSWORD });
    expect(outcome(result)).toStrictEqual({
      status: 'failed',
      heldReason: { kind: 'unsupported', message: LOCKED_FOR_AGENTS },
    });
    const seen = JSON.stringify([result, await auditOf(user)]);
    expect(seen).not.toContain(PASSWORD);
  });

  it('answers an error the agent can retry when the PDF function is out of reach, audited by its code', async () => {
    const user = await setup('mcp-pdf-unreachable', true);
    const result = await importAsAgent(user, statementPdf(NOVEMBER), async () => {
      throw new PdfReaderUnavailableError('unreachable');
    });
    // The code reaches the agent in the error's text; structured content is only for a reason or
    // a refusal (call.ts errorResult), which this error has neither of.
    expect([result.isError, result.content[0]?.text]).toStrictEqual([
      true,
      'Error (unavailable): Nett couldn’t open PDFs just now. Try again in a minute.',
    ]);
    await expect(auditOf(user)).resolves.toStrictEqual([
      ['mcp.import_statement', 'error', { error: 'unavailable' }],
    ]);
  });
});
