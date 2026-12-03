'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { linkArrival, linkErrorCode } from '@/lib/auth/link-arrival';
import type { LinkArrival } from '@/lib/auth/link-arrival';
import { safeNextPath, signInPath } from '@/lib/auth/paths';

type Captured = LinkArrival & { next: string };

let captured: Captured | null = null;

/**
 * Reads what the link brought, once per arrival, and takes the fragment out of the address bar
 * and history at once: the tokens never stay in a URL, a bookmark or a shared screenshot.
 */
function capture(): Captured {
  const { hash, pathname, search } = globalThis.location;
  if (captured === null || hash !== '') {
    captured = { ...linkArrival(hash), next: safeNextPath(new URLSearchParams(search).get('next')) };
    globalThis.history.replaceState(null, '', `${pathname}${search}`);
  }
  return captured;
}

/** Nothing to subscribe to: the arrival is read once and never changes while the page is open. */
function noSubscription(): () => void {
  return function unsubscribe() {
    // Nothing was subscribed.
  };
}

function nothingOnTheServer(): null {
  return null;
}

/** /sign-in?error=…, keeping where the person was going. */
function failurePath(code: string, next: string): string {
  const back = signInPath(next);
  return `${back}${back.includes('?') ? '&' : '?'}error=${code}`;
}

/**
 * The email link's landing (D-046 as amended). The session tokens Supabase put in the URL
 * fragment are posted to this site when the person taps "Continue to nett". A link that brought no
 * tokens (spent or expired) goes to sign-in, which says what to do instead.
 */
export function ContinueLink() {
  const arrival = useSyncExternalStore(noSubscription, capture, nothingOnTheServer);

  useEffect(() => {
    if (arrival?.kind === 'failed') {
      globalThis.location.replace(failurePath(linkErrorCode(arrival.reason), arrival.next));
    }
  }, [arrival]);

  if (arrival?.kind !== 'tokens') {
    return (
      <div aria-hidden="true" className="flex flex-col gap-4">
        <Skeleton className="h-13 w-full rounded-md" />
      </div>
    );
  }
  return (
    <form method="post" action="/auth/continue/session" className="flex flex-col gap-4">
      <input type="hidden" name="access_token" value={arrival.accessToken} />
      <input type="hidden" name="refresh_token" value={arrival.refreshToken} />
      <input type="hidden" name="next" value={arrival.next} />
      <Button type="submit" size="lg">
        Continue to nett
      </Button>
    </form>
  );
}
