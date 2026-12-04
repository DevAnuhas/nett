'use client';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { startOverAction } from '@/lib/actions/workspace';
import { problemToast } from '@/lib/feedback/toasts';
import { StartOverConfirm } from './start-over-confirm';

/**
 * Start over wired to the server: on success setup begins again in onboarding; a refusal is a
 * toast in the error's own words. What the person typed goes to the action, which refuses
 * anything but "start over" by the sheet's own rule.
 */
export function StartOverButton({ disabled }: { disabled: boolean }) {
  const router = useRouter();
  const handleStartOver = useCallback(
    async (typed: string) => {
      const result = await startOverAction(typed);
      if (result.ok) router.push('/onboarding');
      else problemToast(result.error);
    },
    [router],
  );
  return <StartOverConfirm disabled={disabled} onStartOver={handleStartOver} />;
}
