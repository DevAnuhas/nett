'use client';
import { Bot } from 'lucide-react';
import { useCallback, useState } from 'react';
import type { AgentTokenView, CreatedSecret } from '@nett/server/contracts.ts';
import { Button } from '@/components/ui/button';
import { useHydrated } from '@/lib/use-hydrated';
import { AgentTokenForm } from './agent-token-form';
import { CopyField } from './copy-field';

/** A personal access token for your own AI agent, read only or read and write. Shown once. */
export function CreateAgentToken({ mcpUrl }: { mcpUrl: string }) {
  const ready = useHydrated();
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<CreatedSecret<AgentTokenView> | null>(null);
  const handleOpen = useCallback(() => {
    setOpen(true);
    setCreated(null);
  }, []);

  if (!open) {
    return (
      <Button
        onClick={handleOpen}
        variant="outline"
        disabled={!ready}
        aria-busy={!ready}
        className="self-start"
      >
        <Bot aria-hidden="true" />
        Create agent token
      </Button>
    );
  }
  if (created !== null) {
    return (
      <div className="flex flex-col gap-4 rounded-lg border border-mint bg-mint-tint/40 p-4">
        <CopyField
          id="agent-token"
          label="Agent token"
          value={created.token}
          copyLabel="Copy token"
          secret
          hint={`${created.item.scope === 'read' ? 'Read only' : 'Read and write'}. Shown once: nett keeps only a fingerprint of it.`}
        />
        <CopyField
          id="agent-command"
          label="Add it to Claude Code"
          value={`claude mcp add --transport http nett ${mcpUrl} --header "Authorization: Bearer ${created.token}"`}
          copyLabel="Copy command"
        />
      </div>
    );
  }
  return <AgentTokenForm onCreated={setCreated} />;
}
