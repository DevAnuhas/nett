'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { uiFixturesEnabled } from '@/env';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { passkeyFailure } from './messages';
import { passkeyReachHere } from './register-passkey';

/**
 * What a finished autofill (conditional mediation) attempt should do. It runs in the background on
 * page load, so only a success acts; a failure stays quiet (some browsers reject it at once when no
 * passkey exists) and the "Sign in with a passkey" button still works. Only that button's failures
 * are shown. Pure.
 */
export function autofillOutcome(failure: unknown): 'signed-in' | 'stay-quiet' {
  return failure === null ? 'signed-in' : 'stay-quiet';
}

function errorParts(error: unknown): { name: string | undefined; code: string | undefined } {
  if (typeof error !== 'object' || error === null) return { name: undefined, code: undefined };
  const name: unknown = Reflect.get(error, 'name');
  const code: unknown = Reflect.get(error, 'code');
  return {
    name: typeof name === 'string' ? name : undefined,
    code: typeof code === 'string' ? code : undefined,
  };
}

/**
 * Passkey sign-in. Offers passkeys in the email field's autofill (conditional mediation) where
 * the browser supports it, and a button for the browser's passkey sheet everywhere else. `codes`:
 * whether the sign-in email carries a code (D-046), for the words of a failure.
 */
export function usePasskeySignIn(next: string, codes: boolean) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autofill = useRef<AbortController | null>(null);

  const finish = useCallback(
    async (failure: unknown) => {
      if (failure === null) {
        router.replace(next);
        router.refresh();
        return;
      }
      const { name, code } = errorParts(failure);
      // Whether passkeys can work at this address at all, for the words (D-104).
      setError(passkeyFailure(name, code, codes, await passkeyReachHere()));
    },
    [next, router, codes],
  );

  useEffect(() => {
    const controller = new AbortController();
    autofill.current = controller;
    async function listen(): Promise<void> {
      try {
        if (uiFixturesEnabled() || typeof PublicKeyCredential === 'undefined') return;
        const available = await PublicKeyCredential.isConditionalMediationAvailable();
        if (!available || controller.signal.aborted) return;
        const { error: failure } = await createSupabaseBrowser().auth.signInWithPasskey({
          options: { mediation: 'conditional', signal: controller.signal },
        });
        if (!controller.signal.aborted && autofillOutcome(failure) === 'signed-in') await finish(null);
      } catch {
        // Autofill is a convenience: the button below still works.
      }
    }
    // oxlint-disable-next-line no-void -- fire-and-forget; listen() catches every failure itself
    void listen();
    return () => {
      controller.abort();
    };
  }, [finish]);

  const signIn = useCallback(async () => {
    autofill.current?.abort();
    setError(null);
    if (uiFixturesEnabled()) {
      router.replace(next);
      return;
    }
    setPending(true);
    try {
      const { error: failure } = await createSupabaseBrowser().auth.signInWithPasskey();
      setPending(false);
      await finish(failure);
    } catch (error_) {
      setPending(false);
      await finish(error_);
    }
  }, [finish, next, router]);

  return { signIn, pending, error };
}
