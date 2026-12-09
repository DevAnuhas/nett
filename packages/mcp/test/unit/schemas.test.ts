/**
 * Every tool's input contract (good and bad inputs, validated exactly as calls are), the tool list
 * an agent sees, and the descriptions it relies on.
 */
import type { Tool } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { SERVER_INSTRUCTIONS, TOOL_TEXT } from '../../src/descriptions.ts';
import { TOOL_SCOPES } from '../../src/schemas.ts';
import type { ToolName } from '../../src/schemas.ts';
import { listedTools } from '../../src/server.ts';
import { TOOL_NAMES, effectiveSchemas, guessStatementMime } from '../../src/tools.ts';
import { CASES } from '../cases.ts';

/** Validated exactly as a call is: a missing argument object counts as {}. */
function accepts(name: ToolName, input: unknown): boolean {
  return effectiveSchemas[name].safeParse(input ?? {}).success;
}

function isReadOnly(tool: Tool): boolean {
  return tool.annotations?.readOnlyHint === true;
}

function statesAccess(tool: Tool): boolean {
  return (tool.description ?? '').includes('Access: ');
}

/** A description an agent could not work from: too short, or silent about what comes back. */
function isThin(name: ToolName): boolean {
  const { title, description } = TOOL_TEXT[name];
  return description.length < 150 || !description.includes('Returns') || title.length === 0;
}

describe('tool input contracts', () => {
  it('covers every tool', () => {
    expect(Object.keys(CASES).toSorted()).toStrictEqual([...TOOL_NAMES].toSorted());
    expect(TOOL_NAMES).toHaveLength(28);
  });

  it.each(TOOL_NAMES)('%s accepts its good inputs', (name) => {
    const failures = CASES[name].good.filter((input) => !accepts(name, input));
    expect(failures).toStrictEqual([]);
  });

  it.each(TOOL_NAMES)('%s rejects its bad inputs', (name) => {
    const accepted = CASES[name].bad.filter((input) => accepts(name, input));
    expect(accepted).toStrictEqual([]);
  });

  it('lower-cases an upper-case UUID, so it finds the same row', () => {
    const id = '5f0c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b';
    expect(
      effectiveSchemas.add_transaction.parse({
        amount: { minor: 1200, currency: 'LKR' },
        direction: 'out',
        description: 'Sample kiosk',
        categoryId: id.toUpperCase(),
      }).categoryId,
    ).toBe(id);
  });

  it('defaults optional paging and grouping inputs', () => {
    expect(effectiveSchemas.list_transactions.parse({})).toStrictEqual({ limit: 50 });
    expect(effectiveSchemas.get_spending.parse({})).toStrictEqual({
      groupBy: 'category',
      includeProjects: false,
    });
    expect(effectiveSchemas.add_rule.parse(CASES.add_rule.good[0])).toMatchObject({
      direction: 'any',
      applyToExisting: true,
    });
    expect(effectiveSchemas.set_plan.parse(CASES.set_plan.good[7])).toMatchObject({ source: 'agent' });
  });
});

describe('tools/list', () => {
  const tools = listedTools();

  it('exposes bank feed preview and status as read-only and apply as a write', () => {
    expect(
      tools
        .filter((tool) =>
          ['preview_bank_feed', 'apply_bank_feed', 'get_bank_feed_status'].includes(tool.name),
        )
        .map((tool) => [tool.name, isReadOnly(tool)])
        .toSorted(([a], [b]) => String(a).localeCompare(String(b))),
    ).toStrictEqual([
      ['apply_bank_feed', false],
      ['get_bank_feed_status', true],
      ['preview_bank_feed', true],
    ]);
  });

  it('lists all 28 tools with object input schemas', () => {
    expect(tools.map((t) => t.name)).toStrictEqual([...TOOL_NAMES]);
    expect(tools.filter((t) => t.inputSchema.type !== 'object').map((t) => t.name)).toStrictEqual([]);
  });

  it('marks read tools read-only and states the access each needs', () => {
    const readOnly = tools.filter((t) => isReadOnly(t)).map((t) => t.name);
    expect(readOnly).toStrictEqual(TOOL_NAMES.filter((n) => TOOL_SCOPES[n] === 'read'));
    expect(tools.filter((t) => !statesAccess(t)).map((t) => t.name)).toStrictEqual([]);
  });

  it('describes every tool well enough to use without docs', () => {
    const thin = TOOL_NAMES.filter((n) => isThin(n));
    expect(thin).toStrictEqual([]);
    expect(SERVER_INSTRUCTIONS).toContain('minor units');
  });

  it('documents required fields in the JSON schema', () => {
    const settle = tools.find((t) => t.name === 'settle_person');
    expect(settle?.inputSchema.required).toStrictEqual(['personId', 'amount', 'direction', 'accountId']);
  });
});

describe('guessStatementMime', () => {
  it('maps known extensions and falls back to text/plain', () => {
    expect(
      ['a.CSV', 'b.xlsx', 'c.xls', 'd.pdf', 'e.txt', 'noext', 'f.bin'].map((f) => guessStatementMime(f)),
    ).toStrictEqual([
      'text/csv',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
      'application/pdf',
      'text/plain',
      'text/plain',
      'text/plain',
    ]);
  });
});
