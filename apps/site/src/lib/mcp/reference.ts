/**
 * The MCP tool reference the website renders: content/mcp-tools.json, generated from packages/mcp
 * by scripts/site/gen-mcp-tools.ts and held to it by a test. The website never imports the MCP
 * package itself, so it carries no server code.
 */
import generated from '../../../content/mcp-tools.json';
import type { ToolReference, ToolReferenceEntry } from './reference-types.ts';

export type { ToolReference, ToolReferenceEntry } from './reference-types.ts';

function isScope(value: string): value is ToolReferenceEntry['scope'] {
  return value === 'read' || value === 'read_write';
}

/** The generated file, with each scope checked: a JSON import types it as any string. */
export const TOOL_REFERENCE: ToolReference = {
  server: generated.server,
  instructions: generated.instructions,
  tools: generated.tools.map(({ name, title, description, scope, inputSchema, annotations }) => {
    if (!isScope(scope)) throw new Error(`unknown scope for ${name}: ${scope}`);
    return { name, title, description, scope, inputSchema, annotations };
  }),
};

/** The two kinds of access, in the words Settings › Agents uses for them. */
export const SCOPE_LABELS: Readonly<Record<ToolReferenceEntry['scope'], string>> = {
  read: 'Read only',
  read_write: 'Read and write',
};

/** How many tools each kind of access may call: read-only access gets the read tools, read and write gets them all. */
export function toolCounts(reference: ToolReference = TOOL_REFERENCE): { read: number; all: number } {
  return {
    read: reference.tools.filter((tool) => tool.scope === 'read').length,
    all: reference.tools.length,
  };
}

/** A tool's description as paragraphs: the server separates them with a blank line. */
export function descriptionParagraphs(description: string): string[] {
  return description
    .split(/\n{2,}/u)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '');
}

/** What the server says about how a tool behaves, in plain words, from its annotations. */
export function behaviours(tool: ToolReferenceEntry): string[] {
  const { readOnlyHint, destructiveHint, idempotentHint } = tool.annotations;
  return [
    ...(readOnlyHint === true ? ['Changes nothing'] : ['Changes your ledger']),
    ...(destructiveHint === true ? ['Undoes something'] : []),
    ...(idempotentHint === true && readOnlyHint !== true ? ['Safe to repeat'] : []),
  ];
}

/** One tool by name. Throws for a name the server does not list, so a page cannot show a made-up tool. */
export function toolByName(name: string): ToolReferenceEntry {
  const tool = TOOL_REFERENCE.tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`no such MCP tool: ${name}`);
  return tool;
}
