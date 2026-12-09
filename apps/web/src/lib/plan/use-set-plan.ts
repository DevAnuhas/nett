'use client';
import { useCallback, useTransition } from 'react';
import type { SetPlanInput } from '@nett/server/contracts.ts';
import { usePlanSheetClose } from '@/components/plan/plan-sheet-context';
import { setPlanAction } from '@/lib/actions/plan';
import { problemToast, showToast } from '@/lib/feedback/toasts';

/**
 * Saves one plan section, confirms in a toast, and closes the sheet it lives in. `done` closes the
 * sheet for a form that saved some other way (removing a cap, which offers Undo).
 */
export function useSetPlan() {
  const onDone = usePlanSheetClose();
  const [pending, startTransition] = useTransition();
  const save = useCallback(
    (input: SetPlanInput, message: string) => {
      startTransition(async () => {
        const result = await setPlanAction(input);
        if (!result.ok) {
          problemToast(result.error);
          return;
        }
        showToast(message);
        onDone();
      });
    },
    [onDone],
  );
  return { save, pending, done: onDone };
}
