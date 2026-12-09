'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { MouseEvent } from 'react';
import type { RecurringSuggestion } from '@nett/server/recurring.ts';
import { Amount } from '@/components/nett/amount';
import { Button } from '@/components/ui/button';
import type { ActionResult } from '@/lib/data/result';
import { problemToast, showToast } from '@/lib/feedback/toasts';
import { focusAfterRemovalFromTransientList } from '@/lib/focus-after-removal';
import { cadenceLabel, chargeCount, evidenceDates } from '@/lib/format/recurring';

type Decision = 'confirmed' | 'dismissed';

export interface RecurringDecision {
  seriesId: string;
  evidenceVersion: string;
  decision: Decision;
}

interface RecurringCardProps {
  suggestion: RecurringSuggestion;
  today: string;
  /** recurringDecisionAction, passed in by the server list (tests pass their own). */
  decide: (input: RecurringDecision) => Promise<ActionResult<unknown>>;
}

/**
 * A possible recurring charge: its amount, how often, and the statement dates behind it, in the
 * iPhone app's words. Confirming or dismissing it takes the card away, so focus goes to the next
 * card, else the section's heading, else (the last card takes its section with it) the page's
 * heading (D-115). A failed decision keeps the card, and focus goes back to the button that asked:
 * a browser drops focus from a button while it is disabled for the decision.
 */
export function RecurringCard({ suggestion, today, decide }: RecurringCardProps) {
  const card = useRef<HTMLLIElement>(null);
  const [pending, startTransition] = useTransition();
  const [asked, setAsked] = useState<Decision | null>(null);
  // The button pressed. A failure asks, once, for focus to go back to it when the decision has
  // ended, and only if focus fell to the page (the browser dropped it from the disabled button):
  // never over where the person moved it meanwhile, and never after a later decision.
  const pressed = useRef<HTMLButtonElement | null>(null);
  const refocus = useRef(false);
  const [failures, setFailures] = useState(0);
  useEffect(() => {
    // Nothing to give back before a decision has failed, or while one is running.
    if (failures === 0 || pending || !refocus.current) return;
    refocus.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body) pressed.current?.focus();
  }, [failures, pending]);
  const run = useCallback(
    (decision: Decision, button: HTMLButtonElement) => {
      pressed.current = button;
      // Worked out before the card leaves, while "next" is still the card after this one.
      const next = card.current === null ? null : focusAfterRemovalFromTransientList(card.current);
      setAsked(decision);
      startTransition(async () => {
        const result = await decide({
          seriesId: suggestion.seriesId,
          evidenceVersion: suggestion.evidenceVersion,
          decision,
        });
        if (result.ok) {
          showToast(decision === 'confirmed' ? 'Recurring charge confirmed' : 'Suggestion dismissed');
          next?.focus();
        } else {
          problemToast(result.error);
          refocus.current = true;
          setFailures((n) => n + 1);
        }
      });
    },
    [decide, suggestion.evidenceVersion, suggestion.seriesId],
  );
  const confirm = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      run('confirmed', event.currentTarget);
    },
    [run],
  );
  const dismiss = useCallback(
    (event: MouseEvent<HTMLButtonElement>) => {
      run('dismissed', event.currentTarget);
    },
    [run],
  );
  return (
    <li ref={card} className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h3 className="font-medium break-words">{suggestion.merchant}</h3>
      <p className="text-sm text-muted-foreground">
        <Amount value={suggestion.amount} size="sm" className="font-normal" /> ·{' '}
        {cadenceLabel(suggestion.cadence)} · {chargeCount(suggestion.evidence.length)}
      </p>
      <p className="text-sm text-muted-foreground">{evidenceDates(suggestion.evidence, today)}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          onClick={confirm}
          disabled={pending}
          aria-busy={pending && asked === 'confirmed'}
        >
          Confirm recurring
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={dismiss}
          disabled={pending}
          aria-busy={pending && asked === 'dismissed'}
        >
          Dismiss
        </Button>
      </div>
    </li>
  );
}
