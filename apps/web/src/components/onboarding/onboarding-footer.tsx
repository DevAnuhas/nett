'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useTransition } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { updateProfileAction } from '@/lib/actions/settings';
import { nextStep, ONBOARDING_STEPS, stepHref } from '@/lib/onboarding/steps';
import type { OnboardingStep } from '@/lib/onboarding/steps';

interface OnboardingFooterProps {
  step: OnboardingStep;
  /** Saved with Continue when no start date was chosen yet: the default first day nett counts. */
  trackFromDefault: string | null;
}

/** Continue (marks this step done), skip it, or leave setup for later. */
export function OnboardingFooter({ step, trackFromDefault }: OnboardingFooterProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const next = nextStep(step);
  const flag = ONBOARDING_STEPS.find((s) => s.key === step)?.flag ?? 'accountsDone';

  const save = useCallback(
    (onboarding: Record<string, boolean>, to: string) => {
      startTransition(async () => {
        const start = trackFromDefault === null ? {} : { trackFrom: trackFromDefault };
        const result = await updateProfileAction({ onboarding, ...start });
        if (result.ok) router.push(to);
        else toast(result.error.title, { description: result.error.message });
      });
    },
    [router, trackFromDefault],
  );
  const handleContinue = useCallback(() => {
    save({ [flag]: true }, next === null ? '/' : stepHref(next));
  }, [flag, next, save]);
  const handleLater = useCallback(() => {
    save({ dismissed: true }, '/');
  }, [save]);

  return (
    <div className="flex flex-col gap-3 border-t pt-6 sm:flex-row sm:items-center">
      <Button onClick={handleContinue} disabled={pending} aria-busy={pending}>
        {next === null ? 'Finish' : 'Continue'}
      </Button>
      {next === null ? null : (
        <Button asChild variant="ghost">
          <Link href={stepHref(next)}>Skip this step</Link>
        </Button>
      )}
      {/* A quiet text link (P5): Continue is the way forward, this only leaves setup for now. */}
      <Button
        variant="ghost"
        onClick={handleLater}
        disabled={pending}
        className="self-start px-0 text-sm text-muted-foreground underline-offset-4 hover:bg-transparent hover:underline sm:ml-auto sm:self-auto"
      >
        Finish setup later
      </Button>
    </div>
  );
}
