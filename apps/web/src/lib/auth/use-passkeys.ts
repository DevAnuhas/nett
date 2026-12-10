'use client';
import { useCallback, useState, useTransition } from 'react';
import type { ActionResult } from '@/lib/data/result';
import { createSupabaseBrowser } from '@/lib/supabase/client';
import { uiError } from '@/lib/ui-error';
import type { UiError } from '@/lib/ui-error';
import { useHydrated } from '@/lib/use-hydrated';
import { PASSKEY_GONE, PASSKEY_NAME_PROBLEM, renameRefusal, renamedPasskey } from './passkey-name.ts';
import { passkeyItem } from './passkey-items.ts';
import type { PasskeyItem, PasskeysRead } from './passkey-items.ts';
import { registerPasskey } from './register-passkey.ts';

const LOAD_FAILED = 'Passkeys could not be loaded.';

/** A name GoTrue would not keep, said before any request (the iPhone app's words). */
const NAME_REFUSED: UiError = { ...uiError('invalid_input'), message: PASSKEY_NAME_PROBLEM };
const GONE: UiError = { ...uiError('not_found'), message: PASSKEY_GONE };

/**
 * The signed-in user's passkeys (Supabase native): list, add, rename, remove. The list starts as the
 * server read it with the page (loadPasskeys), so the section never changes height on its own after
 * it shows; it is read again here only after the person adds, renames or removes one. Fixture mode
 * changes nothing on the server.
 */
export function usePasskeys(fixture: boolean, initial: PasskeysRead) {
  const [items, setItems] = useState<PasskeyItem[] | null>(initial.ok ? initial.data : null);
  const [error, setError] = useState<string | null>(initial.ok ? null : LOAD_FAILED);
  const [pending, startTransition] = useTransition();

  const load = useCallback(async () => {
    if (fixture) return;
    const { data, error: failure } = await createSupabaseBrowser().auth.passkey.list();
    if (failure !== null) {
      setError(LOAD_FAILED);
      return;
    }
    setItems(data.map((passkey) => passkeyItem(passkey)));
  }, [fixture]);

  const add = useCallback(() => {
    startTransition(async () => {
      setError(null);
      if (fixture) return;
      const added = await registerPasskey();
      if (added === 'added') await load();
      else if (added === 'failed') setError('That passkey was not added. Try again.');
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

  /**
   * Renames a passkey (GoTrue `PATCH /passkeys/:id`); an empty or over-long name is refused here.
   * A passkey removed elsewhere (404) is said in the section, where it outlives the rename sheet,
   * and the list is read again without it.
   */
  const rename = useCallback(
    async (id: string, name: string): Promise<ActionResult<null>> => {
      const friendlyName = renamedPasskey(name);
      if (friendlyName === null) return { ok: false, error: NAME_REFUSED };
      if (fixture) {
        setItems((list) => list?.map((p) => (p.id === id ? { ...p, name: friendlyName } : p)) ?? null);
        return { ok: true, data: null };
      }
      const { error: failure } = await createSupabaseBrowser().auth.passkey.update({
        passkeyId: id,
        friendlyName,
      });
      if (failure !== null) {
        const refusal = renameRefusal(failure.status);
        if (refusal === 'name') return { ok: false, error: NAME_REFUSED };
        if (refusal === 'failed') return { ok: false, error: uiError('unexpected') };
        setError(PASSKEY_GONE);
        await load();
        return { ok: false, error: GONE };
      }
      await load();
      return { ok: true, data: null };
    },
    [fixture, load],
  );

  // ready: false until hydrated, so a tap on Add a passkey is never lost.
  return { items, error, pending, ready: useHydrated(), add, rename, remove };
}
