/** The OAuth consent request, from Supabase Auth's OAuth server (not Nett's database). */
import 'server-only';
import { uiFixturesEnabled } from '@/env';
import { consentView } from '@/lib/oauth/consent';
import type { ConsentView } from '@/lib/oauth/consent';
import { logServerError } from '@/lib/server/log';
import { createSupabaseServer } from '@/lib/supabase/server';
import { uiError } from '@/lib/ui-error';
import type { Loaded } from './load';

const EXPIRED = uiError('not_found', {
  not_found: {
    title: 'This request has expired',
    message: 'Go back to the app and connect again. A request lasts a few minutes.',
  },
});

export async function loadConsent(authorizationId: string): Promise<Loaded<ConsentView>> {
  if (uiFixturesEnabled()) {
    const f = await import('@/dev/fixtures');
    return { ok: true, data: consentView(f.oauthAuthorization(authorizationId)) };
  }
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
  if (error !== null) {
    logServerError('oauth.consent', error);
    return { ok: false, error: EXPIRED };
  }
  return { ok: true, data: consentView(data) };
}
