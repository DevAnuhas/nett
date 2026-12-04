'use client';
import { useCallback, useEffect, useState, useTransition } from 'react';
import type { ActionResult } from '@/lib/data/result';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { uiError } from '@/lib/ui-error';
import { useHydrated } from '@/lib/use-hydrated';
import { PASSKEY_ADD_ELSEWHERE } from './messages.ts';
import { canOfferPasskey } from './passkey-reach.ts';
import { passkeyReachHere, registerPasskey } from './register-passkey.ts';

export interface PasskeyItem {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const FIXTURE_PASSKEYS: PasskeyItem[] = [
  {
    id: 'fixture-passkey',
    name: 'iPhone',
    createdAt: '2026-08-03T18:05:00+05:30',
    lastUsedAt: '2026-12-01T07:58:00+05:30',
  },
];

/** The signed-in user's passkeys (Supabase native): list, add, remove. Fixture mode shows a sample. */
export function usePasskeys(fixture: boolean) {
  const [items, setItems] = useState<PasskeyItem[] | null>(fixture ? FIXTURE_PASSKEYS : null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const load = useCallback(async () => {
    if (fixture) return;
    const { data, error: failure } = await createSupabaseBrowser().auth.passkey.list();
    if (failure !== null) {
      setError('Passkeys could not be loaded.');
      return;
    }
    setItems(
      data.map((p) => ({
        id: p.id,
        name: p.friendly_name ?? 'Passkey',
        createdAt: p.created_at,
        lastUsedAt: p.last_used_at ?? null,
      })),
    );
  }, [fixture]);

  useEffect(() => {
    startTransition(load);
  }, [load]);

  const add = useCallback(() => {
    startTransition(async () => {
      setError(null);
      if (fixture) return;
      const added = await registerPasskey();
      if (added === 'added') await load();
      else if (added === 'failed') {
        // A browser that cannot use this address's passkeys fails every try (D-104): say so.
        const here = canOfferPasskey(await passkeyReachHere());
        setError(here ? 'That passkey was not added. Try again.' : PASSKEY_ADD_ELSEWHERE);
      }
    });
  }, [fixture, load]);

  const remove = useCallback(
    async (id: string): Promise<ActionResult<null>> => {
      if (fixture) return { ok: true, data: null };
      const { error: failure } = await createSupabaseBrowser().auth.passkey.delete({ passkeyId: id });
      if (failure !== null) return { ok: false, error: uiError('unexpected') };
      await load();
      return { ok: true, data: null };
    },
    [fixture, load],
  );

  // ready: false until hydrated, so a tap on Add a passkey is never lost.
  return { items, error, pending, ready: useHydrated(), add, remove };
}
