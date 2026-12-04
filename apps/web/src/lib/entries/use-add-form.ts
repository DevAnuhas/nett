'use client';
import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import { addFormAction } from '@/lib/actions/picker';
import type { AddFormData } from '@/lib/data/types';
import { todayInZone } from '@/lib/format/dates';
import type { UiError } from '@/lib/ui-error';
import { entryView } from './entry-form';
import type { EntryChoices, EntryView } from './entry-form';

/** The choices before anything is picked; `date: null` means today in the owner's time zone. */
type Draft = Omit<EntryChoices, 'date'> & { date: string | null };

const FRESH: Draft = {
  direction: 'out',
  text: '',
  placeId: null,
  categoryId: null,
  incomeId: null,
  date: null,
  personId: null,
  splitHalf: false,
  projectId: null,
};

export interface AddForm {
  /** Null until the lists have loaded. */
  data: AddFormData | null;
  loadError: UiError | null;
  /** Today in the owner's time zone, worked out when the sheet opened: the latest day allowed. */
  today: string | null;
  choices: EntryChoices;
  view: EntryView;
  change: (patch: Partial<Draft>) => void;
  reset: () => void;
}

/**
 * The Add sheet's state: loads its lists each time it opens (new places and projects show, and
 * "today" is worked out again in the owner's time zone), keeps what was picked, and derives the
 * rest through the pure entry-form rules.
 */
export function useAddForm(open: boolean): AddForm {
  const [data, setData] = useState<AddFormData | null>(null);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(FRESH);
  const [, startTransition] = useTransition();

  useEffect(() => {
    if (!open) return;
    startTransition(async () => {
      const loaded = await addFormAction();
      if (!loaded.ok) {
        setLoadError(loaded.error);
        return;
      }
      setLoadError(null);
      setData(loaded.data);
      setToday(todayInZone(new Date(), loaded.data.timeZone));
    });
  }, [open]);

  const change = useCallback((patch: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  }, []);
  const reset = useCallback(() => {
    setDraft(FRESH);
  }, []);

  const choices = useMemo(() => ({ ...draft, date: draft.date ?? today ?? '' }), [draft, today]);
  const view = useMemo(
    () =>
      entryView(choices, {
        accounts: data?.picker.accounts ?? [],
        people: data?.picker.people ?? [],
        today: today ?? '',
      }),
    [choices, data, today],
  );
  return { data, loadError, today, choices, view, change, reset };
}
