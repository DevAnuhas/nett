'use client';
import { useActionState, useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { verifySignInCodeAction } from '@/lib/actions/auth';
import type { CodeCheckState, CodeRequestState } from '@/lib/actions/auth';
import { isCompleteCode, isEmailAddress, normalizeCode } from '@/lib/auth/inputs';
import { RESEND_SECONDS, secondsUntil } from '@/lib/auth/limits';
import { LiveNotice } from './live-notice';
import { checkNotice, sendNotice } from './send-notice';

const IDLE: CodeCheckState = { status: 'idle' };

interface CodeStepProps {
  next: string;
  /** 'sent': this screen just emailed the code. 'have-code': the code came another way. */
  entry: 'sent' | 'have-code';
  email: string;
  onEmailChange: (email: string) => void;
  /** When this screen sent the latest code (ISO), null when it did not. */
  sentAt: string | null;
  send: CodeRequestState;
  sendAction: (formData: FormData) => void;
  sending: boolean;
  showSendResult: boolean;
  onSend: () => void;
  onDifferentEmail: () => void;
  now: number;
}

/** The earliest a new code may be asked for: a minute after the last one, or a limit's own time. */
function resendAt(sentAt: string | null, send: CodeRequestState): number {
  const afterLast = sentAt === null ? 0 : Date.parse(sentAt) + RESEND_SECONDS * 1000;
  const limited =
    send.status === 'limited' && send.limit.kind !== 'hourly' ? Date.parse(send.limit.retryAt) : 0;
  return Math.max(afterLast, limited);
}

/** Step 2: one code field (paste "123 456" works), sent the moment it has six digits. */
export function CodeStep(props: CodeStepProps) {
  const { next, entry, email, onEmailChange, sentAt, send, sendAction, sending, showSendResult, onSend } =
    props;
  const { onDifferentEmail, now } = props;
  const [check, verifyAction, verifying] = useActionState(verifySignInCodeAction, IDLE);
  const [code, setCode] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const submitted = useRef<string | null>(null);

  const ready = isCompleteCode(code) && isEmailAddress(email);
  useEffect(() => {
    // Auto-submit once per complete code; an edited code (after a refusal) submits again.
    if (!ready || verifying || submitted.current === code) return;
    submitted.current = code;
    form.current?.requestSubmit();
  }, [ready, verifying, code]);

  const handleCode = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setCode(normalizeCode(event.target.value));
  }, []);
  const handleEmail = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onEmailChange(event.target.value);
    },
    [onEmailChange],
  );

  const waitSeconds = secondsUntil(new Date(resendAt(sentAt, send)), new Date(now));
  const refused = checkNotice(check, sentAt, now);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-xl font-semibold">Enter your code</h2>
        {entry === 'sent' ? (
          <p className="text-muted-foreground">
            We sent a 6-digit code to <span className="font-medium text-foreground">{email}</span>. It expires
            in 15 minutes.
          </p>
        ) : (
          <p className="text-muted-foreground">Type your email and the 6-digit code from the Nett email.</p>
        )}
      </div>
      <form ref={form} action={verifyAction} className="flex flex-col gap-4">
        <input type="hidden" name="next" value={next} />
        {entry === 'have-code' ? (
          <Field>
            <FieldLabel htmlFor="code-email">Email</FieldLabel>
            <Input
              id="code-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              placeholder="you@example.com"
              value={email}
              onChange={handleEmail}
              required
            />
          </Field>
        ) : (
          <input type="hidden" name="email" value={email} />
        )}
        <Field data-invalid={refused !== null}>
          <FieldLabel htmlFor="code">Code</FieldLabel>
          <Input
            id="code"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            value={code}
            onChange={handleCode}
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the one thing to do on this step is type the code
            autoFocus={entry === 'sent'}
            required
            aria-invalid={refused !== null}
            aria-describedby={refused === null ? undefined : 'code-refused'}
            className="h-14 text-center font-mono text-2xl tracking-[0.35em]"
          />
        </Field>
        {refused === null ? null : <LiveNotice id="code-refused" notice={refused} />}
        <Button type="submit" size="lg" disabled={verifying} aria-busy={verifying}>
          {verifying ? 'Signing you in' : 'Sign in'}
        </Button>
      </form>
      <form action={sendAction} onSubmit={onSend} className="flex flex-col gap-2">
        <input type="hidden" name="next" value={next} />
        <input type="hidden" name="email" value={email} />
        <Button
          type="submit"
          variant="outline"
          size="lg"
          disabled={sending || waitSeconds > 0 || !isEmailAddress(email)}
          aria-busy={sending}
        >
          Send a new code
        </Button>
        {waitSeconds > 0 ? (
          <p className="text-sm text-subtle" aria-live="off">
            You can ask for a new code in {waitSeconds} {waitSeconds === 1 ? 'second' : 'seconds'}.
          </p>
        ) : null}
        {showSendResult && send.status === 'limited' ? (
          <LiveNotice notice={sendNotice(send.limit, now, true)} />
        ) : null}
        {showSendResult && send.status === 'error' ? (
          <p role="alert" className="text-sm font-medium text-attention">
            {send.message}
          </p>
        ) : null}
        {showSendResult && send.status === 'sent' && sentAt !== null ? (
          <output className="text-sm text-subtle">A new code is on its way.</output>
        ) : null}
      </form>
      <Button variant="ghost" className="self-center" onClick={onDifferentEmail}>
        Use a different email
      </Button>
    </div>
  );
}
