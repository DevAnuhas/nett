import { LogOut } from 'lucide-react';
import { SectionHeader } from '@/components/nett/section-header';
import { Button } from '@/components/ui/button';
import { signOutAction } from '@/lib/actions/session';

/**
 * Ends every session of the account, on every browser (supabase-js signOut's default, global
 * scope; checked): with the session check (lib/server/session.ts) their tokens stop working at once.
 * SMS devices and agent tokens keep working.
 */
export function SignOutSection({ email }: { email: string | null }) {
  return (
    <section id="sign-out" aria-labelledby="sign-out-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="sign-out-title" title="Sign out" />
      <form
        action={signOutAction}
        className="flex flex-col gap-3 rounded-lg border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <p className="text-sm text-muted-foreground">
          {email === null ? 'Signed in.' : `Signed in as ${email}.`} Your devices and agent tokens keep
          working.
        </p>
        <Button type="submit" variant="outline" className="self-start sm:self-auto">
          <LogOut aria-hidden="true" />
          Sign out
        </Button>
      </form>
    </section>
  );
}
