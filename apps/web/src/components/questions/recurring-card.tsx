'use client';

import { useCallback, useTransition } from 'react';
import { formatMoney } from '@nett/core/money.ts';
import type { RecurringSuggestion } from '@nett/server/recurring.ts';
import { Button } from '@/components/ui/button';
import { recurringDecisionAction } from '@/lib/actions/recurring';
import { problemToast, showToast } from '@/lib/feedback/toasts';

export function RecurringCard({ suggestion }: { suggestion: RecurringSuggestion }) {
  const [pending, startTransition] = useTransition();
  const decide = useCallback(
    (decision: 'confirmed' | 'dismissed') => {
      startTransition(async () => {
        const result = await recurringDecisionAction({
          seriesId: suggestion.seriesId,
          evidenceVersion: suggestion.evidenceVersion,
          decision,
        });
        if (result.ok) {
          showToast(decision === 'confirmed' ? 'Recurring charge confirmed' : 'Suggestion dismissed');
        } else problemToast(result.error);
      });
    },
    [suggestion.seriesId, suggestion.evidenceVersion],
  );
  const confirm = useCallback(() => {
    decide('confirmed');
  }, [decide]);
  const dismiss = useCallback(() => {
    decide('dismissed');
  }, [decide]);
  return (
    <li className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h3 className="font-medium">{suggestion.merchant}</h3>
      <p className="text-sm text-muted-foreground">
        {formatMoney(suggestion.amount)} · {suggestion.cadence} · {suggestion.evidence.length} statement
        charges
      </p>
      <p className="text-sm text-muted-foreground">
        {suggestion.evidence.map(({ date }) => date).join(' · ')}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={confirm} disabled={pending}>
          Confirm recurring
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={dismiss} disabled={pending}>
          Dismiss
        </Button>
      </div>
    </li>
  );
}
