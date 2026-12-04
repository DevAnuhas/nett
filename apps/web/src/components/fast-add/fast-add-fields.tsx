'use client';
import { useCallback } from 'react';
import { DatePicker } from '@/components/nett/date-picker';
import type { AddForm } from '@/lib/entries/use-add-form';
import { FastAddOptional } from './fast-add-optional';
import { FastAddPhoto } from './fast-add-photo';
import { FastAddPlaces } from './fast-add-places';

interface FastAddFieldsProps {
  form: AddForm;
  photo: File | null;
  onPhoto: (photo: File | null) => void;
}

/** Everything after the amount: where, what, when, then the optional person, project and photo. */
export function FastAddFields({ form, photo, onPhoto }: FastAddFieldsProps) {
  const { data, choices, view, change, today } = form;
  const handleDate = useCallback(
    (iso: string | null) => {
      // The picker is not clearable, so null never comes; keeping the day shown is the safe answer.
      if (iso !== null) change({ date: iso });
    },
    [change],
  );
  return (
    <>
      <FastAddPlaces picker={data?.picker ?? null} choices={choices} view={view} onChange={change} />
      {today === null ? null : (
        <DatePicker
          label="Date"
          value={choices.date ?? today}
          onValueChange={handleDate}
          today={today}
          max={today}
        />
      )}
      <FastAddOptional data={data} choices={choices} view={view} onChange={change} />
      <FastAddPhoto photo={photo} onPhoto={onPhoto} />
    </>
  );
}
