import type { AgentTokenView, OAuthGrantView } from '@nett/server/contracts.ts';
import { Chip } from '@/components/nett/chip';
import { SectionHeader } from '@/components/nett/section-header';
import { mcpServerUrl } from '@/lib/server/endpoints';
import { sectionActions } from '@/lib/settings/demo';
import { lastUsedLine, tokenLine } from '@/lib/settings/token-expiry';
import { CopyField } from './copy-field';
import { CreateAgentToken } from './create-agent-token';
import { DemoNote } from './demo-note';
import { RevokeButton } from './revoke-buttons';

interface AgentsSectionProps {
  tokens: AgentTokenView[];
  grants: OAuthGrantView[];
  now: Date;
  today: string;
  timeZone: string;
  /** The shared demo: no new agent tokens (the server refuses them). */
  demo: boolean;
}

/** Your own AI agent reads and answers through Nett's MCP server, with a token or an OAuth app. */
export function AgentsSection({ tokens, grants, now, today, timeZone, demo }: AgentsSectionProps) {
  const mcpUrl = mcpServerUrl();
  const activeTokens = tokens.filter((t) => t.revokedAt === null);
  const actions = sectionActions(demo, activeTokens.length);
  const activeGrants = grants.filter((g) => g.revokedAt === null);
  return (
    <section id="agents" aria-labelledby="agents-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="agents-title" title="Agents" focusable />
      <p className="-mt-2 text-sm text-muted-foreground">
        Nett has no AI of its own. Your agent does the judgement through this MCP server.
      </p>
      <CopyField id="mcp-url" label="MCP server URL" value={mcpUrl} copyLabel="Copy URL" />
      {activeTokens.length === 0 ? null : (
        <ul aria-label="Agent tokens" className="flex flex-col divide-y rounded-lg border bg-card">
          {activeTokens.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 p-4">
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-medium">{t.name}</span>
                  <Chip>{t.scope === 'read' ? 'Read only' : 'Read and write'}</Chip>
                </span>
                <span className="text-sm text-subtle">{tokenLine(t, { now, today, timeZone })}</span>
              </span>
              <RevokeButton kind="agent" id={t.id} name={t.name} />
            </li>
          ))}
        </ul>
      )}
      {actions.canAdd ? <CreateAgentToken mcpUrl={mcpUrl} /> : null}
      <DemoNote note={actions.note} />
      {activeGrants.length === 0 ? null : (
        <>
          <h3 className="mt-2 text-sm font-semibold text-muted-foreground">Connected apps</h3>
          <ul aria-label="Connected apps" className="flex flex-col divide-y rounded-lg border bg-card">
            {activeGrants.map((g) => (
              <li key={g.id} className="flex items-center justify-between gap-3 p-4">
                <span className="flex min-w-0 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{g.clientName ?? 'Unnamed app'}</span>
                    <Chip>{g.scope === 'read' ? 'Read only' : 'Read and write'}</Chip>
                  </span>
                  <span className="text-sm text-subtle">{lastUsedLine(g.lastUsedAt, today, timeZone)}</span>
                </span>
                <RevokeButton kind="grant" id={g.id} name={g.clientName ?? 'Unnamed app'} />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
