'use client';
import { useCallback, useEffect, useMemo, useState, useTransition } from 'react';
import { addFormAction } from '@/lib/actions/picker';
import type { AddFormData } from '@/lib/data/types';
import type { UiError } from '@/lib/ui-error';
import { entryView } from './entry-form';
import type { EntryChoices, EntryView } from './entry-form';

/** The choices before anything is picked (`date: null`: today, the server's). */
const FRESH: EntryChoices = {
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
  /** Today in the owner's time zone by the server's clock, read when the sheet opened: the latest day allowed. */
  today: string | null;
  choices: EntryChoices;
  view: EntryView;
  change: (patch: Partial<EntryChoices>) => void;
  reset: () => void;
}

/**
 * The Add sheet's state: loads its lists each time it opens (new places and projects show, and
 * "today" is read again from the server, so a device clock that is off never moves it), keeps what
 * was picked, and derives the rest through the pure entry-form rules.
 */
export function useAddForm(open: boolean): AddForm {
  const [data, setData] = useState<AddFormData | null>(null);
  const [loadError, setLoadError] = useState<UiError | null>(null);
  const [today, setToday] = useState<string | null>(null);
  const [draft, setDraft] = useState<EntryChoices>(FRESH);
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
      setToday(loaded.data.today);
    });
  }, [open]);

  const change = useCallback((patch: Partial<EntryChoices>) => {
    setDraft((current) => ({ ...current, ...patch }));
  }, []);
  const reset = useCallback(() => {
    setDraft(FRESH);
  }, []);

  const view = useMemo(
    () =>
      entryView(draft, {
        accounts: data?.picker.accounts ?? [],
        people: data?.picker.people ?? [],
        today: today ?? '',
      }),
    [draft, data, today],
  );
  return { data, loadError, today, choices: draft, view, change, reset };
}
