'use client';
import { StateGlyph } from '@/components/nett/state-glyph';
import { ScopeChoice } from '@/components/settings/scope-choice';
import { Button } from '@/components/ui/button';
import type { ConsentRequest } from '@/lib/oauth/consent';
import { useConsent } from '@/lib/oauth/use-consent';

const SCOPE_WORDS = { read: 'read your ledger', read_write: 'read and change your ledger' } as const;

/** Who is asking, what it may do (the owner picks), Approve or Deny. */
export function ConsentForm({ request, fixture }: { request: ConsentRequest; fixture: boolean }) {
  const { scope, setScope, outcome, pending, approve, deny } = useConsent(request, fixture);
  const { client } = request;
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-balance">Connect {client.name} to nett?</h1>
        <p className="text-muted-foreground">
          {client.host ?? 'This app'} wants to work with your ledger. You are signed in as{' '}
          <span className="font-medium text-foreground">{request.email}</span>.
        </p>
      </header>
      <ScopeChoice value={scope} onChange={setScope} idPrefix="consent" />
      <p className="text-sm text-subtle">
        Everything it does appears in your Activity log. Disconnect it any time in Settings, under Agents.
      </p>
      <output className="flex items-center gap-2 font-semibold empty:hidden">
        {outcome === 'approved' ? (
          <>
            <StateGlyph kind="verified" size={20} />
            {client.name} can now {SCOPE_WORDS[scope]}.
          </>
        ) : null}
        {outcome === 'denied' ? `${client.name} was not connected.` : null}
      </output>
      {outcome === null ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button onClick={approve} disabled={pending} aria-busy={pending}>
            Approve
          </Button>
          <Button variant="outline" onClick={deny} disabled={pending}>
            Deny
          </Button>
        </div>
      ) : null}
    </div>
  );
}
