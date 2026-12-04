'use client';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { startOverAction } from '@/lib/actions/workspace';
import { problemToast } from '@/lib/feedback/toasts';
import { StartOverConfirm } from './start-over-confirm';

interface StartOverButtonProps {
  disabled: boolean;
  today: string;
  defaultDay: string;
}

/**
 * Start over wired to the server: on success setup begins again in onboarding; a refusal is a toast
 * in the error's own words (the limit's with the wait, as the app shows them). What the person
 * typed and the day they picked go to the action, which refuses anything but "start over" by the
 * sheet's own rule, and a day that isn't one.
 */
export function StartOverButton({ disabled, today, defaultDay }: StartOverButtonProps) {
  const router = useRouter();
  const handleStartOver = useCallback(
    async (typed: string, day: string) => {
      const result = await startOverAction({ confirmation: typed, trackFrom: day });
      if (result.ok) router.push('/onboarding');
      else problemToast(result.error);
    },
    [router],
  );
  return (
    <StartOverConfirm
      disabled={disabled}
      today={today}
      defaultDay={defaultDay}
      onStartOver={handleStartOver}
    />
  );
}
