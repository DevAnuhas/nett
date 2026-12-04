import type { Metadata } from 'next';
import { AuthPage } from '@/components/auth/auth-page';
import { ConfirmLink } from '@/components/auth/confirm-link';
import { CONFIRM_LEAD } from '@/lib/auth/messages';

// same-origin, as on /auth/continue: the URL carries a live token hash until the tap, and no
// other site may ever see it in a Referer, while this site's own posts keep their Origin.
export const metadata: Metadata = { title: 'Continue to Nett', referrer: 'same-origin' };

/**
 * Where every auth email's link lands (D-102): `?token_hash=…&type=…`. Static: a GET, a HEAD or a
 * prefetch gets the same page for any link and spends nothing. The tap verifies.
 */
export default function ConfirmEmailLinkPage() {
  return (
    <AuthPage title="Continue to Nett" lead={CONFIRM_LEAD}>
      <ConfirmLink />
    </AuthPage>
  );
}
