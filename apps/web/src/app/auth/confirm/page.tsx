import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthPage } from '@/components/auth/auth-page';
import { ConfirmContent } from '@/components/auth/confirm-content';
import { Skeleton } from '@/components/ui/skeleton';
import { CONTINUE_LEAD } from '@/lib/auth/messages';

// same-origin, as on /auth/continue: the tap's post must carry this site's Origin.
export const metadata: Metadata = { title: 'Continue to nett', referrer: 'same-origin' };

const BUTTON_FALLBACK = (
  <div aria-hidden="true" className="flex flex-col gap-4">
    <Skeleton className="h-13 w-full rounded-md" />
  </div>
);

/**
 * nett's own email-link page (D-046 as amended): what the journeys, and a custom-SMTP email later,
 * link to. A GET only names the account; the tap posts the token hash to /auth/confirm/session.
 */
export default function ConfirmPage({ searchParams }: PageProps<'/auth/confirm'>) {
  return (
    <AuthPage title="Continue to nett" lead={CONTINUE_LEAD}>
      <Suspense fallback={BUTTON_FALLBACK}>
        <ConfirmContent searchParams={searchParams} />
      </Suspense>
    </AuthPage>
  );
}
