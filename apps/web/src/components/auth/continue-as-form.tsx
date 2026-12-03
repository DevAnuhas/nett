import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';

interface ContinueAsFormProps {
  /** The email-link POST that verifies what the link brought. */
  action: '/auth/continue/session' | '/auth/confirm/session';
  /** Whose account the tap signs into, masked ("o•••@gmail.com"). */
  account: string;
  /** The hidden inputs posted with the tap. */
  children: ReactNode;
}

/**
 * "Continue as o•••@…": the one tap that finishes an email link (D-046 as amended). It names the
 * account, because a link someone else sent would sign this browser into theirs (login CSRF).
 */
export function ContinueAsForm({ action, account, children }: ContinueAsFormProps) {
  return (
    <form method="post" action={action} className="flex flex-col gap-4">
      {children}
      <Button type="submit" size="lg">
        Continue as {account}
      </Button>
    </form>
  );
}
