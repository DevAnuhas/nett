'use client';
import { KeyRound } from 'lucide-react';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { dismissPasskeyOfferAction } from '@/lib/actions/auth';
import { NOT_NOW_KEY, PASSKEY_OFFER_BODY, notNowHolds, notNowUntil } from '@/lib/auth/passkey-offer';
import { canOfferPasskey } from '@/lib/auth/passkey-reach';
import { passkeyReachHere, platformPasskeyAvailable, registerPasskey } from '@/lib/auth/register-passkey';

type Phase = 'checking' | 'hidden' | 'offer' | 'added' | 'failed';

function readNotNow(): string | null {
  try {
    return localStorage.getItem(NOT_NOW_KEY);
  } catch {
    return null; // storage blocked (private mode): the offer may simply show again
  }
}

function rememberNotNow(): void {
  try {
    localStorage.setItem(NOT_NOW_KEY, notNowUntil(new Date()));
  } catch {
    // Storage blocked: "Not now" holds for this page only.
  }
}

/**
 * "Sign in faster next time: add a passkey", once, after a code or link sign-in, on a device that
 * can make one with its own lock, at an address where this browser can use the passkey (D-104),
 * unless "Not now" was chosen here in the last 30 days. After a domain move this is the
 * re-enrolment: a code sign-in where no passkey worked is followed by this offer.
 */
export function PasskeyPrompt({ fixture }: { fixture: boolean }) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let current = true;
    async function decide(): Promise<void> {
      // Not where this browser cannot use this address's passkeys (D-104): adding one would fail.
      const show =
        !notNowHolds(readNotNow(), new Date()) &&
        (await platformPasskeyAvailable()) &&
        canOfferPasskey(await passkeyReachHere());
      if (current) setPhase(show ? 'offer' : 'hidden');
    }
    // oxlint-disable-next-line no-void -- fire-and-forget; decide() cannot throw
    void decide();
    return () => {
      current = false;
    };
  }, []);

  const add = useCallback(() => {
    startTransition(async () => {
      const added = fixture ? 'added' : await registerPasskey();
      if (added === 'cancelled') return;
      setPhase(added === 'added' ? 'added' : 'failed');
      if (added === 'added') await dismissPasskeyOfferAction();
    });
  }, [fixture]);
  const notNow = useCallback(() => {
    rememberNotNow();
    setPhase('hidden');
    startTransition(async () => {
      await dismissPasskeyOfferAction();
    });
  }, []);

  if (phase === 'checking' || phase === 'hidden') return null;
  if (phase === 'added') {
    return (
      <output className="mb-6 flex items-center gap-3 rounded-lg border bg-card p-4 text-sm">
        <KeyRound aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
        Passkey added. Next time, choose Sign in with a passkey.
      </output>
    );
  }
  return (
    <section
      aria-labelledby="passkey-offer-title"
      className="mb-6 flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:gap-4"
    >
      <KeyRound aria-hidden="true" className="size-6 shrink-0 text-muted-foreground" />
      <div className="flex flex-1 flex-col gap-0.5">
        <h2 id="passkey-offer-title" className="font-semibold">
          Sign in faster next time: add a passkey
        </h2>
        <p className="text-sm text-muted-foreground">
          {phase === 'failed'
            ? 'That passkey was not added. Try again, or add one later in Settings.'
            : PASSKEY_OFFER_BODY}
        </p>
      </div>
      <div className="flex gap-2">
        <Button onClick={add} disabled={pending} aria-busy={pending}>
          Add a passkey
        </Button>
        <Button variant="ghost" onClick={notNow} disabled={pending}>
          Not now
        </Button>
      </div>
    </section>
  );
}
