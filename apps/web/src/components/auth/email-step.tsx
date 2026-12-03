'use client';
import { KeyRound, Mail } from 'lucide-react';
import { useCallback, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { CodeRequestState } from '@/lib/actions/auth';
import { usePasskeySignIn } from '@/lib/auth/use-passkey';
import { LiveNotice } from './live-notice';
import { sendNotice } from './send-notice';

interface EmailStepProps {
  next: string;
  email: string;
  onEmailChange: (email: string) => void;
  send: CodeRequestState;
  sendAction: (formData: FormData) => void;
  sending: boolean;
  /** Whether `send` came from this step (a later step shows its own results). */
  showSendResult: boolean;
  onSend: () => void;
  onHaveCode: () => void;
  now: number;
}

/** Step 1: the email address, "Email me a code", "I have a code", and passkeys as they always were. */
export function EmailStep(props: EmailStepProps) {
  const { next, email, onEmailChange, send, sendAction, sending, showSendResult, onSend, onHaveCode, now } =
    props;
  const passkey = usePasskeySignIn(next);
  const [, startTransition] = useTransition();
  const invalid = showSendResult && send.status === 'error';

  const handleEmail = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onEmailChange(event.target.value);
    },
    [onEmailChange],
  );
  const handlePasskey = useCallback(() => {
    startTransition(async () => {
      await passkey.signIn();
    });
  }, [passkey]);

  return (
    <div className="flex flex-col gap-6">
      <form action={sendAction} onSubmit={onSend} className="flex flex-col gap-4">
        <input type="hidden" name="next" value={next} />
        <Field data-invalid={invalid}>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="username webauthn"
            placeholder="you@example.com"
            value={email}
            onChange={handleEmail}
            required
            aria-invalid={invalid}
          />
          {invalid ? <FieldError>{send.message}</FieldError> : null}
        </Field>
        {showSendResult && send.status === 'limited' ? (
          <LiveNotice notice={sendNotice(send.limit, now)} />
        ) : null}
        <Button type="submit" size="lg" disabled={sending} aria-busy={sending}>
          <Mail aria-hidden="true" />
          {sending ? 'Sending your code' : 'Email me a code'}
        </Button>
        <Button type="button" variant="ghost" className="self-center" onClick={onHaveCode}>
          I have a code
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
            Works once you have added a passkey after signing in with a code.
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
