// oxlint-disable-next-line import/no-nodejs-modules -- reads the committed file; tests run in Node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { SERVER_INSTRUCTIONS, TOOL_SCOPES, listedTools } from '../../packages/mcp/src/index.ts';
import { MCP_TOOLS_PATH, buildToolReference } from './gen-mcp-tools.ts';

async function committed(): Promise<unknown> {
  return JSON.parse(await readFile(new URL(`../../${MCP_TOOLS_PATH}`, import.meta.url), 'utf8'));
}

/** A value as it is once written to a file and read back: nothing undefined, nothing but JSON. */
function asWritten(value: unknown): unknown {
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- a clone keeps undefined; a JSON file does not
  return JSON.parse(JSON.stringify(value));
}

describe('the website’s MCP tool reference', () => {
  it('is exactly what packages/mcp publishes now: run bun scripts/site/gen-mcp-tools.ts after a tool changes', async () => {
    await expect(committed()).resolves.toStrictEqual(asWritten(buildToolReference()));
  });

  it('lists every tool the server lists, in the server’s order', () => {
    expect(buildToolReference().tools.map((tool) => tool.name)).toStrictEqual(
      listedTools().map((tool) => tool.name),
    );
  });

  it('carries each tool’s title, description, input schema and annotations as tools/list sends them', () => {
    const published = listedTools().map(({ name, title, description, inputSchema, annotations }) => ({
      name,
      title,
      description,
      inputSchema,
      annotations,
    }));
    const reference = buildToolReference().tools.map(
      ({ name, title, description, inputSchema, annotations }) => ({
        name,
        title,
        description,
        inputSchema,
        annotations,
      }),
    );
    expect(asWritten(reference)).toStrictEqual(asWritten(published));
  });

  it('gives each tool the scope the server checks', () => {
    const scopes = Object.fromEntries(buildToolReference().tools.map((tool) => [tool.name, tool.scope]));
    expect(scopes).toStrictEqual({ ...TOOL_SCOPES });
  });

  it('carries the instructions the server gives an assistant when it connects', () => {
    expect(buildToolReference().instructions).toBe(SERVER_INSTRUCTIONS);
  });
});
