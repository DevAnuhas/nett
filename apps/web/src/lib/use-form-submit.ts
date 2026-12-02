'use client';
import { useCallback } from 'react';
import type { SubmitEvent } from 'react';

/**
 * onSubmit for forms with typed (uncontrolled) fields. `<form action={fn}>` resets those fields
 * once the action ends, even when it refused the input or the server said no, so a person would
 * retype everything. This hands the data over and leaves the fields alone; close or clear the form
 * yourself on success.
 */
export function useFormSubmit(
  handler: (data: FormData) => void,
): (event: SubmitEvent<HTMLFormElement>) => void {
  return useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      handler(new FormData(event.currentTarget));
    },
    [handler],
  );
}
