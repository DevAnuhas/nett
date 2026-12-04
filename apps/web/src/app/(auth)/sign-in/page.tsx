import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthPage } from '@/components/auth/auth-page';
import { SignInContent } from '@/components/auth/sign-in-content';
import { LegalLinks } from '@/components/legal/legal-links';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata: Metadata = { title: 'Sign in' };

const FORM_FALLBACK = (
  <div aria-hidden="true" className="flex flex-col gap-4">
    <Skeleton className="h-4 w-12" />
    <Skeleton className="h-12 w-full rounded-md" />
    <Skeleton className="h-13 w-full rounded-md" />
  </div>
);

/** Sign in with an email link or a passkey, or look around the demo workspace. */
export default function SignInPage({ searchParams }: PageProps<'/sign-in'>) {
  return (
    <AuthPage title="Sign in" lead="Your bank SMS and statements, reconciled to the cent." verified>
      <Suspense fallback={FORM_FALLBACK}>
        <SignInContent searchParams={searchParams} />
      </Suspense>
      <LegalLinks />
    </AuthPage>
  );
}
