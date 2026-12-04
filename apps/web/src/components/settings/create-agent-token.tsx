'use client';
import { Bot } from 'lucide-react';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import type { AgentTokenView, CreatedSecret } from '@nett/server/contracts.ts';
import { TextField } from '@/components/nett/text-field';
import { Button } from '@/components/ui/button';
import { createAgentTokenAction } from '@/lib/actions/settings';
import { CopyField } from './copy-field';
import { ScopeChoice } from './scope-choice';
import { useFormSubmit } from '@/lib/use-form-submit';

/** A personal access token for your own AI agent, read only or read and write. Shown once. */
export function CreateAgentToken({ mcpUrl }: { mcpUrl: string }) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<'read' | 'read_write'>('read');
  const [created, setCreated] = useState<CreatedSecret<AgentTokenView> | null>(null);
  const [pending, startTransition] = useTransition();
  const handleOpen = useCallback(() => {
    setOpen(true);
    setCreated(null);
  }, []);
  const handleCreate = useCallback(
    (data: FormData) => {
      const name = data.get('tokenName');
      if (typeof name !== 'string' || name.trim() === '') return;
      startTransition(async () => {
        const result = await createAgentTokenAction({ name: name.trim(), scope });
        if (!result.ok) {
          toast(result.error.title, { description: result.error.message });
          return;
        }
        setCreated(result.data);
      });
    },
    [scope],
  );

  const { onSubmit: submit, ready } = useFormSubmit(handleCreate);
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
          hint={`${created.item.scope === 'read' ? 'Read only' : 'Read and write'}. Shown once: Nett keeps only a fingerprint of it.`}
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
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <TextField id="token-name" name="tokenName" label="Token name" placeholder="Claude Code" required />
      <ScopeChoice value={scope} onChange={setScope} />
      <Button type="submit" disabled={pending || !ready} aria-busy={pending || !ready} className="self-start">
        Create token
      </Button>
    </form>
  );
}
