'use client';
import { startTransition as startUndo, useCallback, useState, useTransition } from 'react';
import type { PlanView } from '@nett/server/contracts.ts';
import { AmountField } from '@/components/nett/amount-field';
import { PlaceSelect } from '@/components/people/place-select';
import { Button } from '@/components/ui/button';
import { setPlanAction } from '@/lib/actions/plan';
import type { PlaceOption } from '@/lib/data/types';
import { problemToast, showToast, undoToast } from '@/lib/feedback/toasts';
import {
  CAP_SAVED,
  CAP_UNDO_HINT,
  UNDO_FAILED,
  capRemoval,
  capRestore,
  removedCapMessage,
} from '@/lib/plan/caps';
import { useSetPlan } from '@/lib/plan/use-set-plan';

type Cap = PlanView['caps'][number];

interface CapFormProps {
  categories: PlaceOption[];
  /** Editing an existing cap. */
  existing?: Cap;
}

/** Undo sets the cap again; the form is gone by then, so it runs on its own. */
function restore(cap: Cap): void {
  startUndo(async () => {
    const result = await setPlanAction(capRestore(cap));
    if (result.ok) showToast(CAP_SAVED);
    else showToast(UNDO_FAILED, result.error.message);
  });
}

/**
 * A per-cycle limit on one category. Only capped categories get a bar on Home. Removing one offers
 * Undo for 10 s instead of asking first (the iPhone app's).
 */
export function CapForm({ categories, existing }: CapFormProps) {
  const { save, pending, done } = useSetPlan();
  const [categoryId, setCategoryId] = useState<string | null>(existing?.categoryId ?? null);
  const [minor, setMinor] = useState<number | null>(existing?.cap.minor ?? null);
  const [removing, startRemoving] = useTransition();
  const handleSave = useCallback(() => {
    if (categoryId !== null && minor !== null) {
      save({ section: 'cap', categoryId, capMinor: minor }, CAP_SAVED);
    }
  }, [categoryId, minor, save]);
  const handleRemove = useCallback(() => {
    if (existing === undefined) return;
    startRemoving(async () => {
      const result = await setPlanAction(capRemoval(existing));
      if (!result.ok) {
        problemToast(result.error);
        return;
      }
      done();
      undoToast(removedCapMessage(existing), () => {
        restore(existing);
      });
    });
  }, [done, existing]);
  const busy = pending || removing;
  return (
    <form action={handleSave} className="flex flex-col gap-5">
      <PlaceSelect label="Category" places={categories} value={categoryId} onChange={setCategoryId} />
      <AmountField
        label="Cap per cycle"
        defaultMinor={existing?.cap.minor ?? null}
        onValueChange={setMinor}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="lg"
          disabled={busy || categoryId === null || minor === null}
          aria-busy={pending}
        >
          Save cap
        </Button>
        {existing === undefined ? null : (
          <Button
            type="button"
            variant="destructive"
            size="lg"
            onClick={handleRemove}
            disabled={busy}
            aria-busy={removing}
          >
            Remove cap
          </Button>
        )}
      </div>
      {existing === undefined ? null : <p className="text-sm text-subtle">{CAP_UNDO_HINT}</p>}
    </form>
  );
}
