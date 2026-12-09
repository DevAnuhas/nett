/**
 * Writes the website's MCP tool reference from packages/mcp: exactly what the server publishes in
 * `tools/list` (names, titles, descriptions, JSON input schemas, annotations), each tool's scope,
 * and the server's instructions. The file is committed, the website renders it, and
 * gen-mcp-tools.test.ts fails when it and the package differ, so the page cannot drift from the
 * server.
 *
 * Usage, from the repo root: bun scripts/site/gen-mcp-tools.ts
 */
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import type { ToolReference, ToolReferenceEntry } from '../../apps/site/src/lib/mcp/reference-types.ts';
import { SERVER_INSTRUCTIONS } from '../../packages/mcp/src/descriptions.ts';
import { TOOL_SCOPES } from '../../packages/mcp/src/schemas.ts';
import type { ToolName } from '../../packages/mcp/src/schemas.ts';
import { SERVER_INFO, listedTools } from '../../packages/mcp/src/server.ts';

/** Repo-relative path of the generated reference. */
export const MCP_TOOLS_PATH = 'apps/site/content/mcp-tools.json';

function isToolName(name: string): name is ToolName {
  return Object.hasOwn(TOOL_SCOPES, name);
}

/**
 * The reference, built from the package as it is now. It is written as JSON, so anything undefined
 * in it is simply absent from the file.
 */
export function buildToolReference(): ToolReference {
  const tools = listedTools().map((tool): ToolReferenceEntry => {
    if (!isToolName(tool.name)) throw new Error(`listed tool without a scope: ${tool.name}`);
    return {
      name: tool.name,
      title: tool.title ?? tool.name,
      description: tool.description ?? '',
      scope: TOOL_SCOPES[tool.name],
      inputSchema: tool.inputSchema,
      annotations: { ...tool.annotations },
    };
  });
  return { server: { ...SERVER_INFO }, instructions: SERVER_INSTRUCTIONS, tools };
}

async function main(): Promise<void> {
  const file = fileURLToPath(new URL(`../../${MCP_TOOLS_PATH}`, import.meta.url));
  await writeFile(file, `${JSON.stringify(buildToolReference(), null, 2)}\n`);
  // The repo's formatter decides the layout, so `bun run fmt:check` passes on the generated file.
  // oxlint-disable-next-line node/no-sync -- one formatter call in a CLI entry point
  execFileSync('bunx', ['oxfmt', file], { stdio: 'inherit' });
  process.stdout.write(`wrote ${MCP_TOOLS_PATH}\n`);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main();
}
