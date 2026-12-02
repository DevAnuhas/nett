'use client';
import { KeyRound, Mail } from 'lucide-react';
import { useActionState, useCallback, useState, useTransition } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { sendMagicLinkAction } from '@/lib/actions/auth';
import type { MagicLinkState } from '@/lib/actions/auth';
import { usePasskeySignIn } from '@/lib/auth/use-passkey';
import { LinkSent } from './link-sent';

interface SignInFormProps {
  next: string;
  /** From ?error= on the URL, already turned into words. */
  notice: string | null;
}

const INITIAL: MagicLinkState = { status: 'idle', email: '', message: null };

export function SignInForm({ next, notice }: SignInFormProps) {
  const [state, sendLink, sending] = useActionState(sendMagicLinkAction, INITIAL);
  const [editing, setEditing] = useState(false);
  const passkey = usePasskeySignIn(next);
  const [, startTransition] = useTransition();

  const handleDifferentEmail = useCallback(() => {
    setEditing(true);
  }, []);
  const handleSubmit = useCallback(() => {
    setEditing(false);
  }, []);
  const handlePasskey = useCallback(() => {
    startTransition(async () => {
      await passkey.signIn();
    });
  }, [passkey]);

  if (state.status === 'sent' && !editing) {
    return <LinkSent email={state.email} onDifferentEmail={handleDifferentEmail} />;
  }

  return (
    <div className="flex flex-col gap-6">
      {notice === null ? null : (
        <Alert className="border-destructive/35 bg-attention-tint">
          <AlertDescription className="text-attention">{notice}</AlertDescription>
        </Alert>
      )}
      <form action={sendLink} onSubmit={handleSubmit} className="flex flex-col gap-4">
        <input type="hidden" name="next" value={next} />
        <Field data-invalid={state.status === 'error'}>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="username webauthn"
            placeholder="you@example.com"
            defaultValue={state.email}
            required
            aria-invalid={state.status === 'error'}
          />
          {state.status === 'error' ? <FieldError>{state.message}</FieldError> : null}
        </Field>
        <Button type="submit" size="lg" disabled={sending} aria-busy={sending}>
          <Mail aria-hidden="true" />
          {sending ? 'Sending the link' : 'Email me a sign-in link'}
        </Button>
      </form>
      <div className="flex items-center gap-3 text-sm text-subtle" aria-hidden="true">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
      <div className="flex flex-col gap-2">
        <Button
          variant="outline"
          size="lg"
          onClick={handlePasskey}
          disabled={passkey.pending}
          aria-busy={passkey.pending}
        >
          <KeyRound aria-hidden="true" />
          {passkey.pending ? 'Waiting for your passkey' : 'Sign in with a passkey'}
        </Button>
        {passkey.error === null ? (
          <p className="text-sm text-subtle">
            Works once you have added a passkey after your first email sign-in.
          </p>
        ) : (
          <p role="alert" className="text-sm font-medium text-attention">
            {passkey.error}
          </p>
        )}
      </div>
    </div>
  );
}
