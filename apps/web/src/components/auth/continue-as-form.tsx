import { Button } from '@/components/ui/button';

interface ContinueAsFormProps {
  /** The email link's access token: posted, never shown, never put in a URL. */
  accessToken: string;
  /** The full address the tap signs into (login CSRF: the person can see it is not theirs). */
  account: string;
  next: string;
}

/**
 * "Continue as <full address>" (D-046): one tap posts the access token to this site, which ends
 * that session and signs the browser in with a fresh one. Shared by /auth/continue (a /verify link)
 * and /auth/confirm (a token hash verified on a tap, D-102).
 */
export function ContinueAsForm({ accessToken, account, next }: ContinueAsFormProps) {
  return (
    <form method="post" action="/auth/continue/session" className="flex flex-col gap-4">
      <input type="hidden" name="access_token" value={accessToken} />
      <input type="hidden" name="next" value={next} />
      {/* The address is the point of the button (login CSRF): it wraps rather than overflow. */}
      <Button type="submit" size="lg" className="h-auto min-h-13 py-3 whitespace-normal">
        <span>
          Continue as <span className="break-all">{account}</span>
        </span>
      </Button>
    </form>
  );
}
