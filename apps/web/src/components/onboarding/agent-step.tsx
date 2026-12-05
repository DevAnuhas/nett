import { CopyField } from '@/components/settings/copy-field';
import { CreateAgentToken } from '@/components/settings/create-agent-token';
import { mcpServerUrl } from '@/lib/server/endpoints';

/** Step 4: Nett has no AI of its own; the owner's agent connects over MCP with a token. */
export function AgentStep() {
  const mcpUrl = mcpServerUrl();
  return (
    <div className="flex flex-col gap-4">
      <CopyField id="mcp-url" label="MCP server URL" value={mcpUrl} copyLabel="Copy URL" />
      <CreateAgentToken mcpUrl={mcpUrl} />
    </div>
  );
}
