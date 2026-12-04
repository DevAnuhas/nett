'use client';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { START_OVER_PHRASE } from '@nett/core/typed-phrase.ts';
import { startOverAction } from '@/lib/actions/workspace';
import { problemToast } from '@/lib/feedback/toasts';
import { StartOverConfirm } from './start-over-confirm';

interface StartOverButtonProps {
  disabled: boolean;
  today: string;
  defaultDay: string;
}

/**
 * Start over wired to the server: on success setup begins again in onboarding; a refusal is a
 * toast in the error's own words (the limit's with the wait, as the app shows them). The sheet hands over no
 * text (it enables its button only once "start over" is typed), so the phrase is sent as such: the
 * action still refuses any call without it.
 */
export function StartOverButton({ disabled, today, defaultDay }: StartOverButtonProps) {
  const router = useRouter();
  const handleStartOver = useCallback(
    async (day: string) => {
      const result = await startOverAction({ confirmation: START_OVER_PHRASE, trackFrom: day });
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
