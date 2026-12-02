'use server';
/** Sign out. The proxy and every page re-check the session, so this only needs to end it. */
import { redirect } from 'next/navigation';
import { uiFixturesEnabled } from '@/env';
import { createSupabaseServer } from '@/lib/supabase/server';

export async function signOutAction(): Promise<void> {
  if (!uiFixturesEnabled()) {
    const supabase = await createSupabaseServer();
    await supabase.auth.signOut();
  }
  redirect('/sign-in');
}
