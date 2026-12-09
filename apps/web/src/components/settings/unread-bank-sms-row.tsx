'use client';
import { useCallback, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import type { learnSmsAction } from '@/lib/actions/learn-sms';
import { showToast } from '@/lib/feedback/toasts';
import { evidenceWhen } from '@/lib/format/evidence';
import { learnedNote } from '@/lib/settings/learn-sms';
import type { UnreadSms } from '@/lib/settings/learn-sms';
import { useHydrated } from '@/lib/use-hydrated';

interface UnreadBankSmsRowProps {
  message: UnreadSms;
  today: string;
  timeZone: string;
  learnAction: typeof learnSmsAction;
}

/**
 * One message nothing read: its sender, when it arrived, its text as the bank wrote it, and Learn
 * this wording. What learning did is a toast (the refreshed list drops a message Nett has read);
 * a refusal stays in this row, in words for people.
 */
export function UnreadBankSmsRow({ message, today, timeZone, learnAction }: UnreadBankSmsRowProps) {
  const ready = useHydrated();
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const when = evidenceWhen('sms', message.receivedAt, today, timeZone);
  const handleLearn = useCallback(() => {
    setProblem(null);
    startTransition(async () => {
      const result = await learnAction(message.originalId);
      if (!result.ok) {
        setProblem(result.error.message);
        return;
      }
      const note = learnedNote(result.data);
      showToast(note.title, note.description);
    });
  }, [learnAction, message.originalId]);
  const busy = pending || !ready;
  return (
    <li className="flex flex-col gap-3 p-4">
      <p className="text-sm text-subtle">
        <span className="font-medium break-words text-muted-foreground">{message.sender}</span> {when}
      </p>
      <blockquote className="rounded-lg rounded-tl-xs bg-muted px-3.5 py-3 text-sm text-pretty break-words">
        {message.text}
      </blockquote>
      {problem === null ? null : (
        <p role="alert" className="text-sm font-medium text-attention">
          {problem}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        aria-label={`Learn this wording (${message.sender}, ${when})`}
        disabled={busy}
        aria-busy={busy}
        onClick={handleLearn}
      >
        Learn this wording
      </Button>
    </li>
  );
}
