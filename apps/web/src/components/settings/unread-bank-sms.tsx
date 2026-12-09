'use client';
import { useId } from 'react';
import { LEARNING_SENT } from '@nett/core/ai-disclosure.ts';
import { ErrorState } from '@/components/nett/error-state';
import { learnSmsAction } from '@/lib/actions/learn-sms';
import type { Loaded } from '@/lib/data/load';
import type { UnreadSmsView } from '@/lib/settings/learn-sms';
import { UnreadBankSmsRow } from './unread-bank-sms-row';

const EXPLANATION =
  'These came from senders you added, in a wording Nett hasn’t learned yet. Nett can learn a wording with AI from one of them, then read the bank’s messages in it by itself.';

interface UnreadBankSmsProps {
  loaded: Loaded<UnreadSmsView>;
  /** The public demo: Bank SMS capture is off there, so none of this shows. */
  demo: boolean;
  /** The viewer's today and time zone: when each message arrived. */
  today: string;
  timeZone: string;
  /** The server action; tests pass their own (components cannot mock modules). */
  learnAction?: typeof learnSmsAction;
}

/**
 * Messages Nett couldn't read from senders the person added (D-132), each with Learn this wording
 * (D-131). Renders nothing while format learning is off, so there is no trigger, and nothing when
 * every message was read. Self-contained: render it wherever Settings has `loadUnreadSms()`'s
 * result. Its data failing to load says so in place.
 */
export function UnreadBankSms({
  loaded,
  demo,
  today,
  timeZone,
  learnAction = learnSmsAction,
}: UnreadBankSmsProps) {
  const headingId = useId();
  if (demo) return null;
  if (!loaded.ok) return <ErrorState error={loaded.error} compact />;
  const { learningOn, messages } = loaded.data;
  if (!learningOn || messages.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h4 id={headingId} className="text-sm font-semibold">
        Messages Nett couldn’t read
      </h4>
      <p className="text-sm text-muted-foreground">{EXPLANATION}</p>
      <p className="text-sm text-muted-foreground">{LEARNING_SENT.messages}</p>
      <ul aria-labelledby={headingId} className="flex flex-col divide-y rounded-lg border bg-card">
        {messages.map((message) => (
          <UnreadBankSmsRow
            key={message.originalId}
            message={message}
            today={today}
            timeZone={timeZone}
            learnAction={learnAction}
          />
        ))}
      </ul>
    </div>
  );
}
