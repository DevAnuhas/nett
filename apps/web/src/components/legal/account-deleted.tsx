import { AuthPage } from '@/components/auth/auth-page';
import { InlineLink } from '@/components/legal/inline-link';
import { LegalLinks } from '@/components/legal/legal-links';
import { ChevronLink } from '@/components/nett/chevron-link';

/**
 * Where Delete account lands (D-107), signed out. Static: it reads no session and no data, so anyone
 * can open it and it says nothing about any account in particular. `filesLeft` is the page for a
 * deletion whose sweep after the account failed: it never says every file is gone. Copy is draft
 * for the owner.
 */
export function AccountDeleted({ filesLeft }: { filesLeft: boolean }) {
  return (
    <AuthPage title="Your account is deleted" lead="Nett has deleted your account and everything in it.">
      <div className="flex flex-col gap-3 text-muted-foreground">
        {filesLeft ? (
          <p>
            Your ledger, SMS, phones, agent tokens, passkeys and activity log are gone, and you are signed out
            on every device. Your statement files and receipt photos are deleted too, except any file that was
            still uploading as your account went, which can stay in storage for now.
          </p>
        ) : (
          <p>
            Your ledger, SMS, statement files, receipt photos, phones, agent tokens, passkeys and activity log
            are gone, and you are signed out on every device.
          </p>
        )}
        <p>
          Your phone’s Shortcut can’t send to Nett any more: you can delete it, and its automation, from the
          Shortcuts app.
        </p>
        <p>
          The request logs of Nett’s hosting providers can keep traces of your last visits, such as your IP
          address, for up to a day.{' '}
          <InlineLink href="/privacy#deletion">What is left, and for how long</InlineLink>
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <ChevronLink href="/sign-in">Back to sign in</ChevronLink>
        <LegalLinks />
      </div>
    </AuthPage>
  );
}
