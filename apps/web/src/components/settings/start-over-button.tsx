'use client';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { startOverAction } from '@/lib/actions/workspace';
import { problemToast } from '@/lib/feedback/toasts';
import { START_OVER_PHRASE } from '@nett/core/typed-phrase.ts';
import { StartOverConfirm } from './start-over-confirm';

/**
 * Start over wired to the server: on success setup begins again in onboarding; a refusal is a
 * toast in the error's own words. The sheet hands over no text (it enables its button only once
 * "start over" is typed), so the phrase is sent as such: the action still refuses any call
 * without it.
 */
export function StartOverButton({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const handleStartOver = useCallback(async () => {
    const result = await startOverAction(START_OVER_PHRASE);
    if (result.ok) router.push('/onboarding');
    else problemToast(result.error);
  }, [router]);
  return <StartOverConfirm disabled={disabled} onStartOver={handleStartOver} />;
}
