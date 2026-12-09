/**
 * The shape of the MCP tool reference: what scripts/site/gen-mcp-tools.ts writes to
 * content/mcp-tools.json and what the website reads from it. One definition for both sides.
 */

export interface ToolReferenceEntry {
  name: string;
  title: string;
  description: string;
  /** What a token needs to call it: `read`, or `read_write` for a tool that changes the ledger. */
  scope: 'read' | 'read_write';
  inputSchema: Record<string, unknown>;
  annotations: Record<string, unknown>;
}

export interface ToolReference {
  server: { name: string; title: string; version: string };
  /** What the server tells an assistant when it connects. */
  instructions: string;
  tools: ToolReferenceEntry[];
}
