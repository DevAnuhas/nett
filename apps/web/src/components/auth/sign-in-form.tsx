'use client';
import { useActionState, useCallback, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { sendSignInCodeAction } from '@/lib/actions/auth';
import type { CodeRequestState } from '@/lib/actions/auth';
import { useNow } from '@/lib/auth/use-now';
import { CodeStep } from './code-step';
import { EmailStep } from './email-step';

interface SignInFormProps {
  next: string;
  /** From ?error= on the URL, already turned into words. */
  notice: string | null;
  /** Whether the email carries a 6-digit code (D-046). Off: the email is a link, no code step. */
  codes: boolean;
}

const INITIAL: CodeRequestState = { status: 'idle', email: '' };

type Step = { name: 'email' } | { name: 'code'; entry: 'sent' | 'have-code' };

/**
 * Sign in with a passkey, or by email. With codes on: step 1 asks for the email, step 2 takes the
 * 6-digit code (inside the installed app, no hop through Safari), with "I have a code" for a code
 * asked for on another device. With codes off (the default until custom SMTP, D-046): the email
 * carries a link, the form says so after sending, and nothing ever asks for a code.
 */
export function SignInForm({ next, notice, codes }: SignInFormProps) {
  const [step, setStep] = useState<Step>({ name: 'email' });
  const [email, setEmail] = useState('');
  const [sentAt, setSentAt] = useState<string | null>(null);
  /** Which step asked for the latest send, so each shows only its own result. */
  const [sendFrom, setSendFrom] = useState<Step['name']>('email');
  const now = useNow();

  const sendAndAdvance = useCallback(
    async (previous: CodeRequestState, formData: FormData) => {
      const result = await sendSignInCodeAction(previous, formData);
      if (result.status === 'sent') {
        setSentAt(result.sentAt);
        if (codes) setStep({ name: 'code', entry: 'sent' });
      }
      return result;
    },
    [codes],
  );
  const [send, sendAction, sending] = useActionState(sendAndAdvance, INITIAL);

  const sendFromEmail = useCallback(() => {
    setSendFrom('email');
  }, []);
  const sendFromCode = useCallback(() => {
    setSendFrom('code');
  }, []);
  const haveCode = useCallback(() => {
    setStep({ name: 'code', entry: 'have-code' });
  }, []);
  const differentEmail = useCallback(() => {
    setStep({ name: 'email' });
    setSendFrom('code');
  }, []);

  if (codes && step.name === 'code') {
    return (
      <CodeStep
        next={next}
        entry={step.entry}
        email={email}
        onEmailChange={setEmail}
        sentAt={step.entry === 'sent' ? sentAt : null}
        send={send}
        sendAction={sendAction}
        sending={sending}
        showSendResult={sendFrom === 'code'}
        onSend={sendFromCode}
        onDifferentEmail={differentEmail}
        now={now}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {notice === null ? null : (
        <Alert className="border-destructive/35 bg-attention-tint">
          <AlertDescription className="text-attention">{notice}</AlertDescription>
        </Alert>
      )}
      <EmailStep
        next={next}
        email={email}
        onEmailChange={setEmail}
        send={send}
        sendAction={sendAction}
        sending={sending}
        showSendResult={sendFrom === 'email'}
        onSend={sendFromEmail}
        onHaveCode={haveCode}
        codes={codes}
        now={now}
      />
    </div>
  );
}
