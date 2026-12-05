'use client';
import { useCallback, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { recordGrantAction } from '@/lib/actions/settings';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { safeRedirect } from './consent';
import type { ConsentRequest } from './consent';

export type Scope = 'read' | 'read_write';
export type ConsentOutcome = 'approved' | 'denied' | null;

const NOT_FINISHED = { description: 'Go back to the app and connect again.' } as const;

/** Leave for the app's redirect, if it is a web address. */
function leaveFor(url: string): void {
  const safe = safeRedirect(url);
  if (safe === null) toast('The app gave an address Nett will not open', NOT_FINISHED);
  else globalThis.location.assign(safe);
}

/**
 * Approve: record Nett's scope for this client first (the MCP server refuses a client without a
 * grant), then approve at Supabase and return to the app. Deny records nothing. Fixture mode stops
 * before Supabase and shows the outcome instead.
 */
export function useConsent(request: ConsentRequest, fixture: boolean) {
  const [scope, setScope] = useState<Scope>('read');
  const [outcome, setOutcome] = useState<ConsentOutcome>(null);
  const [pending, startTransition] = useTransition();

  const approve = useCallback(() => {
    startTransition(async () => {
      const grant = await recordGrantAction({
        clientId: request.client.id,
        clientName: request.client.name,
        scope,
      });
      if (!grant.ok) {
        toast(grant.error.title, { description: grant.error.message });
        return;
      }
      if (fixture) {
        setOutcome('approved');
        return;
      }
      const { data, error } = await createSupabaseBrowser().auth.oauth.approveAuthorization(
        request.authorizationId,
        {
          skipBrowserRedirect: true,
        },
      );
      if (error === null) leaveFor(data.redirect_url);
      else toast('Could not finish connecting', NOT_FINISHED);
    });
  }, [fixture, request, scope]);

  const deny = useCallback(() => {
    startTransition(async () => {
      if (fixture) {
        setOutcome('denied');
        return;
      }
      const { data, error } = await createSupabaseBrowser().auth.oauth.denyAuthorization(
        request.authorizationId,
        {
          skipBrowserRedirect: true,
        },
      );
      if (error === null) leaveFor(data.redirect_url);
      else toast('Could not send your answer', NOT_FINISHED);
    });
  }, [fixture, request]);

  return { scope, setScope, outcome, pending, approve, deny };
}
