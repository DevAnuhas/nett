import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { loadProfile } from '@/lib/data/settings';
import { offerOnboarding, onboardingProgress } from '@/lib/onboarding/steps';

/**
 * Offered on Home until every setup step is done or the owner chose "Finish setup later". On
 * desktop it is one row, so the accounts under it stay in the first screen (design review 3).
 */
export async function OnboardingCard() {
  const profile = await loadProfile();
  if (!profile.ok || !offerOnboarding(profile.data)) return null;
  const { done, total } = onboardingProgress(profile.data.onboarding);
  return (
    <section
      aria-labelledby="setup-title"
      className="flex flex-col gap-3 rounded-lg border bg-card p-4 lg:flex-row lg:items-center lg:gap-6 lg:py-3"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3 lg:justify-start">
          <h2 id="setup-title" className="text-lg font-semibold">
            Finish setting up
          </h2>
          <span className="nett-amount text-sm text-subtle">
            {done} of {total} done
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          Your accounts, SMS forwarding, a first statement and your agent. A few minutes each.
        </p>
      </div>
      <Button asChild className="self-start lg:self-center">
        <Link href="/onboarding">Continue setup</Link>
      </Button>
    </section>
  );
}
