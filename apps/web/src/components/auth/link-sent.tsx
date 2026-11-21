import { Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface LinkSentProps {
  email: string;
  onDifferentEmail: () => void;
}

/** After the magic link is sent: say where it went and what happens next. */
export function LinkSent({ email, onDifferentEmail }: LinkSentProps) {
  return (
    <output className="flex flex-col gap-4 rounded-lg border bg-card p-5">
      <Mail aria-hidden="true" className="size-6 text-muted-foreground" />
      <span className="flex flex-col gap-1">
        <span className="text-lg font-semibold">Check your email</span>
        <span className="text-muted-foreground">
          We sent a sign-in link to <span className="font-medium text-foreground">{email}</span>. It works
          once and expires in an hour. You can close this tab.
        </span>
      </span>
      <Button variant="ghost" className="-ml-3 self-start" onClick={onDifferentEmail}>
        Use a different email
      </Button>
    </output>
  );
}
