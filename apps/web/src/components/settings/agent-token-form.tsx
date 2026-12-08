'use client';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import type { AgentTokenView, CreatedSecret } from '@nett/server/contracts.ts';
import { TextField } from '@/components/nett/text-field';
import { Button } from '@/components/ui/button';
import { createAgentTokenAction } from '@/lib/actions/settings';
import { DEFAULT_TOKEN_EXPIRY, expiryDays } from '@/lib/settings/token-expiry';
import type { TokenExpiry } from '@/lib/settings/token-expiry';
import { useFormSubmit } from '@/lib/use-form-submit';
import { ScopeChoice } from './scope-choice';
import { TokenExpiryChoice } from './token-expiry-choice';

/**
 * Name, what it can do, and when it stops working (the iPhone app's "Expires", default Never).
 * Hands the token, shown once, to `onCreated`.
 */
export function AgentTokenForm({
  onCreated,
}: {
  onCreated: (created: CreatedSecret<AgentTokenView>) => void;
}) {
  const [scope, setScope] = useState<'read' | 'read_write'>('read');
  const [expiry, setExpiry] = useState<TokenExpiry>(DEFAULT_TOKEN_EXPIRY);
  const [pending, startTransition] = useTransition();
  const handleCreate = useCallback(
    (data: FormData) => {
      const name = data.get('tokenName');
      if (typeof name !== 'string' || name.trim() === '') return;
      startTransition(async () => {
        const result = await createAgentTokenAction({
          name: name.trim(),
          scope,
          expiresInDays: expiryDays(expiry),
        });
        if (!result.ok) {
          toast(result.error.title, { description: result.error.message });
          return;
        }
        onCreated(result.data);
      });
    },
    [expiry, onCreated, scope],
  );
  const { onSubmit: submit, ready } = useFormSubmit(handleCreate);
  return (
    <form onSubmit={submit} className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <TextField id="token-name" name="tokenName" label="Token name" placeholder="Claude Code" required />
      <ScopeChoice value={scope} onChange={setScope} />
      <TokenExpiryChoice value={expiry} onChange={setExpiry} />
      <Button type="submit" disabled={pending || !ready} aria-busy={pending || !ready} className="self-start">
        Create token
      </Button>
    </form>
  );
}
