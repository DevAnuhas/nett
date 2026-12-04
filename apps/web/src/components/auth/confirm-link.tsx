'use client';
import { useCallback, useEffect, useState, useSyncExternalStore, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { confirmEmailLinkAction } from '@/lib/actions/confirm-link';
import type { ConfirmResult } from '@/lib/actions/confirm-link';
import { confirmArrival, confirmErrorCode } from '@/lib/auth/confirm-link';
import type { ConfirmArrival } from '@/lib/auth/confirm-link';
import { CONFIRM_CHANGE_WAITING, CONTINUE_LEAD } from '@/lib/auth/messages';
import { signInErrorPath } from '@/lib/auth/paths';
import { ContinueAsForm } from './continue-as-form';

let read: { search: string; arrival: ConfirmArrival } | null = null;

/** The link's query, read once per address (a stable value for useSyncExternalStore). */
function arrivalHere(): ConfirmArrival {
  const { search } = globalThis.location;
  if (read?.search !== search) read = { search, arrival: confirmArrival(search) };
  return read.arrival;
}

/** Nothing to subscribe to: the address does not change while the page is open. */
function noSubscription(): () => void {
  return function unsubscribe() {
    // Nothing was subscribed.
  };
}

function nothingOnTheServer(): null {
  return null;
}

const PLACEHOLDER = (
  <div aria-hidden="true" className="flex flex-col gap-4">
    <Skeleton className="h-13 w-full rounded-md" />
  </div>
);

/** Why this visit ends on sign-in: a link that is not ours, or a tap Auth refused or could not answer. */
function failureOf(
  arrival: ConfirmArrival | null,
  result: ConfirmResult | null,
): 'spent' | 'unavailable' | null {
  if (arrival?.kind === 'broken') return 'spent';
  return result?.kind === 'failed' ? result.reason : null;
}

/**
 * /auth/confirm (D-102). Opening it does nothing: the server renders the same static page for any
 * link, and this reads the token hash in the browser. Continue spends it through Supabase Auth
 * (a server action); then "Continue as <address>" signs in through the same swap as every email
 * link. A link that is not one of ours, or one Auth refuses, goes to sign-in, which says what to do.
 */
export function ConfirmLink() {
  const arrival = useSyncExternalStore(noSubscription, arrivalHere, nothingOnTheServer);
  const [result, setResult] = useState<ConfirmResult | null>(null);
  const [pending, startTransition] = useTransition();
  const failure = failureOf(arrival, result);
  const link = arrival?.kind === 'link' ? arrival : null;

  useEffect(() => {
    if (failure !== null && arrival !== null) {
      globalThis.location.replace(signInErrorPath(confirmErrorCode(failure), arrival.next));
    }
  }, [failure, arrival]);

  const verify = useCallback(() => {
    if (link === null) return;
    startTransition(async () => {
      setResult(await confirmEmailLinkAction(link.tokenHash, link.type));
    });
  }, [link]);

  if (link === null || failure !== null) return PLACEHOLDER;
  if (result?.kind === 'tokens') {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-muted-foreground">{CONTINUE_LEAD}</p>
        <ContinueAsForm accessToken={result.accessToken} account={result.account} next={link.next} />
      </div>
    );
  }
  if (result?.kind === 'confirmed') {
    return <output className="block rounded-lg border bg-card p-4">{CONFIRM_CHANGE_WAITING}</output>;
  }
  return (
    <Button size="lg" className="min-h-13" onClick={verify} disabled={pending} aria-busy={pending}>
      Continue
    </Button>
  );
}
