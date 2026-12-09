import { TOOL_REFERENCE } from '@/lib/mcp/reference';
import { MCP_URL } from '@/lib/site';

/**
 * The tool reference as data, for an assistant: the server's address, then exactly what
 * content/mcp-tools.json holds. Nothing here depends on the request, so it is built once.
 */
export const dynamic = 'force-static';

export function GET(): Response {
  return Response.json(
    { url: MCP_URL, ...TOOL_REFERENCE },
    { headers: { 'cache-control': 'public, max-age=300, s-maxage=3600' } },
  );
}
