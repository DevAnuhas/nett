import { Check } from 'lucide-react';
import Link from 'next/link';
import type { ProfileView } from '@nett/server/contracts.ts';
import { ONBOARDING_STEPS, stepHref } from '@/lib/onboarding/steps';
import type { OnboardingStep } from '@/lib/onboarding/steps';
import { cn } from '@/lib/utils';

interface OnboardingStepperProps {
  step: OnboardingStep;
  flags: ProfileView['onboarding'];
}

/** The four steps as links: any step can be opened, finished ones are ticked. */
export function OnboardingStepper({ step, flags }: OnboardingStepperProps) {
  return (
    <nav aria-label="Setup steps">
      <ol className="grid grid-cols-4 gap-1.5">
        {ONBOARDING_STEPS.map((s, index) => {
          const current = s.key === step;
          const done = flags[s.flag];
          return (
            <li key={s.key}>
              <Link
                href={stepHref(s.key)}
                aria-current={current ? 'step' : undefined}
                className="group flex min-h-11 flex-col gap-1.5 pt-1"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-1 rounded-full bg-border',
                    (current || done) && 'bg-mint',
                    current && 'bg-primary',
                  )}
                />
                <span
                  className={cn(
                    'flex items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground',
                    current && 'font-semibold text-foreground',
                  )}
                >
                  {done ? <Check aria-hidden="true" className="size-3.5 shrink-0 text-positive" /> : null}
                  <span className="sr-only">{`Step ${index + 1}: `}</span>
                  {/* Phones show the short word; screen readers always hear the full title. */}
                  <span aria-hidden="true" className="truncate sm:hidden">
                    {s.short}
                  </span>
                  <span className="sr-only sm:not-sr-only sm:truncate">{s.title}</span>
                  {done ? <span className="sr-only"> (done)</span> : null}
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
