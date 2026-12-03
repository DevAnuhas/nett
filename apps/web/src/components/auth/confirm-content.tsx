import { redirect } from 'next/navigation';
import { parseEmailOtpType, safeNextPath, signInErrorPath } from '@/lib/auth/paths';
import { signInLinkAccount } from '@/lib/auth/sign-in-link';
import { ContinueAsForm } from './continue-as-form';

interface ConfirmContentProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(value: string | string[] | undefined): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * /auth/confirm?token_hash=…&type=…&next=…: names the account and waits for the tap. Nothing is
 * verified on this GET, so a mail scanner neither signs in nor uses the token up. A token that is
 * used, unknown or malformed goes to sign-in, which says what to do.
 */
export async function ConfirmContent({ searchParams }: ConfirmContentProps) {
  const params = await searchParams;
  const tokenHash = first(params.token_hash) ?? '';
  const type = parseEmailOtpType(first(params.type));
  const next = safeNextPath(first(params.next));
  const account = type === null ? null : await signInLinkAccount(tokenHash);
  if (type === null || account === null) redirect(signInErrorPath('link-spent', next));
  return (
    <ContinueAsForm action="/auth/confirm/session" account={account}>
      <input type="hidden" name="token_hash" value={tokenHash} />
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="next" value={next} />
    </ContinueAsForm>
  );
}
