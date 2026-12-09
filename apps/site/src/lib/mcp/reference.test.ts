import { describe, expect, it } from 'vitest';
import {
  SCOPE_LABELS,
  TOOL_REFERENCE,
  behaviours,
  descriptionParagraphs,
  toolByName,
  toolCounts,
} from './reference';
import type { ToolReferenceEntry } from './reference';

/** A tool that is missing something the page prints. */
function isIncomplete(tool: ToolReferenceEntry): boolean {
  return [tool.name, tool.title, tool.description].includes('') || tool.inputSchema.type !== 'object';
}

/** A tool that needs write access yet claims to change nothing. */
function contradictsItself(tool: ToolReferenceEntry): boolean {
  return tool.scope === 'read_write' && behaviours(tool).includes('Changes nothing');
}

describe('the tool reference the website renders', () => {
  it('is the generated file: every tool with a name, a title, a description and an object schema', () => {
    expect(TOOL_REFERENCE.tools.length).toBeGreaterThan(0);
    expect(TOOL_REFERENCE.tools.filter((tool) => isIncomplete(tool))).toStrictEqual([]);
  });

  it('names each tool once', () => {
    const names = TOOL_REFERENCE.tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('finds a tool by name, and refuses a name the server does not list', () => {
    expect(toolByName('get_safe_to_spend').scope).toBe('read');
    expect(() => toolByName('delete_everything')).toThrow('no such MCP tool: delete_everything');
  });

  it('counts what each kind of access may call', () => {
    const counts = toolCounts();
    expect([counts.all, counts.read > 0, counts.read < counts.all]).toStrictEqual([
      TOOL_REFERENCE.tools.length,
      true,
      true,
    ]);
  });

  it('labels access in the words Settings uses', () => {
    expect(SCOPE_LABELS).toStrictEqual({ read: 'Read only', read_write: 'Read and write' });
  });

  it('never calls a tool that needs write access "changes nothing"', () => {
    const wrong = TOOL_REFERENCE.tools.filter((tool) => contradictsItself(tool));
    expect(wrong.map((tool) => tool.name)).toStrictEqual([]);
  });

  it('says in plain words how a tool behaves', () => {
    expect({
      read: behaviours(toolByName('get_balances')),
      write: behaviours(toolByName('add_transaction')),
      undo: behaviours(toolByName('undo_rule')),
    }).toStrictEqual({
      read: ['Changes nothing'],
      write: ['Changes your ledger'],
      undo: ['Changes your ledger', 'Undoes something', 'Safe to repeat'],
    });
  });
});

describe('descriptionParagraphs', () => {
  it('splits on blank lines and drops empty paragraphs', () => {
    expect(descriptionParagraphs('One.\n\nTwo\nstill two.\n\n\n\nThree.\n')).toStrictEqual([
      'One.',
      'Two\nstill two.',
      'Three.',
    ]);
  });

  it('is empty for an empty description', () => {
    expect(descriptionParagraphs('  \n ')).toStrictEqual([]);
  });
});
