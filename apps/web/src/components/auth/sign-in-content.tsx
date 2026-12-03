import { emailCodesEnabled } from '@/env';
import { signInErrorMessage } from '@/lib/auth/messages';
import { safeNextPath } from '@/lib/auth/paths';
import { DemoEntry } from './demo-entry';
import { SignInForm } from './sign-in-form';

interface SignInContentProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(value: string | string[] | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

export async function SignInContent({ searchParams }: SignInContentProps) {
  const params = await searchParams;
  return (
    <>
      <SignInForm
        next={safeNextPath(first(params.next))}
        notice={signInErrorMessage(first(params.error), emailCodesEnabled())}
        codes={emailCodesEnabled()}
      />
      <DemoEntry />
    </>
  );
}
