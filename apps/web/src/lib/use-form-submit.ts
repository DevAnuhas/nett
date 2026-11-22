'use client';
import { useCallback } from 'react';
import type { SubmitEvent } from 'react';
import { useHydrated } from './use-hydrated';

export interface FormSubmit {
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  /**
   * False until React has hydrated the page: a submit (or the button that opens the form) would
   * be silently dropped before then, so render them disabled and aria-busy while this is false.
   */
  ready: boolean;
}

/**
 * For forms with typed (uncontrolled) fields. `<form action={fn}>` resets those fields once the
 * action ends, even when it refused the input or the server said no, so a person would retype
 * everything. onSubmit hands the data over and leaves the fields alone (close or clear the form
 * yourself on success); `ready` says whether input can be taken yet.
 */
export function useFormSubmit(handler: (data: FormData) => void): FormSubmit {
  const ready = useHydrated();
  const onSubmit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      handler(new FormData(event.currentTarget));
    },
    [handler],
  );
  return { onSubmit, ready };
}
