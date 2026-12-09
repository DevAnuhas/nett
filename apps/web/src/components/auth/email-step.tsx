'use client';
import { KeyRound, Mail } from 'lucide-react';
import { useCallback, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import type { CodeRequestState } from '@/lib/actions/auth';
import { emailStepCopy } from '@/lib/auth/sign-in-mode';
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
  /** Whether the email carries a code (D-046); off means a link and no code step. */
  codes: boolean;
  now: number;
}

/**
 * Step 1: the email address and the send button ("Email me a code", or "Email me a sign-in link"
 * while codes are off), "I have a code" only with codes on, and passkeys as they always were.
 */
export function EmailStep(props: EmailStepProps) {
  const {
    next,
    email,
    onEmailChange,
    send,
    sendAction,
    sending,
    showSendResult,
    onSend,
    onHaveCode,
    codes,
    now,
  } = props;
  const copy = emailStepCopy(codes);
  const linkSent = copy.sent !== null && showSendResult && send.status === 'sent' ? copy.sent : null;
  const passkey = usePasskeySignIn(next, codes);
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
            aria-describedby={invalid ? 'email-error' : undefined}
          />
          {invalid ? <FieldError id="email-error">{send.message}</FieldError> : null}
        </Field>
        {showSendResult && send.status === 'limited' ? (
          <LiveNotice notice={sendNotice(send.limit, now, codes)} />
        ) : null}
        {linkSent === null ? null : (
          <output className="flex flex-col gap-1 rounded-md border bg-card p-4 text-sm">
            <p className="font-medium">{linkSent.title}</p>
            <p className="text-muted-foreground">{linkSent.body}</p>
          </output>
        )}
        <Button type="submit" size="lg" disabled={sending} aria-busy={sending}>
          <Mail aria-hidden="true" />
          {sending ? copy.submitting : copy.submit}
        </Button>
        {copy.offersHaveCode ? (
          <Button type="button" variant="ghost" className="self-center" onClick={onHaveCode}>
            I have a code
          </Button>
        ) : null}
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
          <p className="text-sm text-subtle">{copy.passkeyHint}</p>
        ) : (
          <p role="alert" className="text-sm font-medium text-attention">
            {passkey.error}
          </p>
        )}
      </div>
    </div>
  );
}
