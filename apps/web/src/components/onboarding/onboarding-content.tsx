import { workspace } from '@nett/server';
import { ErrorState } from '@/components/nett/error-state';
import { TrackFromForm } from '@/components/settings/track-from-form';
import { loadProfile } from '@/lib/data/settings';
import { getViewer } from '@/lib/data/viewer';
import { currentStep, ONBOARDING_STEPS } from '@/lib/onboarding/steps';
import type { OnboardingStep } from '@/lib/onboarding/steps';
import { OnboardingFooter } from './onboarding-footer';
import { OnboardingStepBody } from './onboarding-step-body';
import { OnboardingStepper } from './onboarding-stepper';

type Params = Record<string, string | string[] | undefined>;

const INTRO: Record<OnboardingStep, string> = {
  accounts:
    'Add each bank account and credit card you want nett to follow. Cash is already here. The card ending matches SMS; the account number matches statements.',
  shortcut:
    'The nett shortcut sends each bank alert from your iPhone the moment it arrives, so spending shows up within seconds.',
  import:
    'Download a statement from internet banking and drop it here. nett checks every row and verifies the balance to the cent.',
  agent:
    'nett has no AI of its own. Your agent reads your ledger and answers questions through nett’s MCP server.',
};

export async function OnboardingContent({ searchParams }: { searchParams: Promise<Params> }) {
  const [params, profile, viewer] = await Promise.all([searchParams, loadProfile(), getViewer()]);
  if (!profile.ok) return <ErrorState error={profile.error} />;
  const { onboarding, trackFrom } = profile.data;
  // The first day nett counts, chosen on the first step: the first of this month unless changed.
  const startDefault = workspace.trackFromDefault(viewer.today);
  const step = currentStep(params.step, onboarding);
  const index = ONBOARDING_STEPS.findIndex((s) => s.key === step);
  const title = ONBOARDING_STEPS[index]?.title ?? '';
  return (
    <div className="flex flex-col gap-8">
      <OnboardingStepper step={step} flags={onboarding} />
      <header className="flex flex-col gap-2">
        <p className="text-sm font-medium text-subtle">
          Set up nett · Step {index + 1} of {ONBOARDING_STEPS.length}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="max-w-prose text-muted-foreground">{INTRO[step]}</p>
      </header>
      {step === 'accounts' ? (
        <TrackFromForm
          trackFrom={trackFrom}
          suggested={startDefault}
          today={viewer.today}
          countingFrom={trackFrom ?? startDefault}
        />
      ) : null}
      <OnboardingStepBody step={step} searchParams={searchParams} />
      <OnboardingFooter
        step={step}
        trackFromDefault={step === 'accounts' && trackFrom === null ? startDefault : null}
      />
    </div>
  );
}
