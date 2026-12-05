import type { Metadata } from 'next';
import { AuthPage } from '@/components/auth/auth-page';
import { ContinueLink } from '@/components/auth/continue-link';
import { CONTINUE_LEAD } from '@/lib/auth/messages';

// same-origin, not no-referrer: under no-referrer a browser sends `Origin: null` even with a
// same-site form, and the session handler refuses any post whose Origin is not this site. (A
// fragment is never part of a Referer, and other sites get nothing.)
export const metadata: Metadata = { title: 'Continue to Nett', referrer: 'same-origin' };

/**
 * Where the sign-in email's link lands (D-046 as amended): Supabase's /verify sends the session
 * here in the URL fragment, which never reaches a server. The button names the account; one tap
 * posts the access token to this site, which swaps the link's session for a fresh one.
 */
export default function ContinueToNettPage() {
  return (
    <AuthPage title="Continue to Nett" lead={CONTINUE_LEAD}>
      <ContinueLink />
    </AuthPage>
  );
}
