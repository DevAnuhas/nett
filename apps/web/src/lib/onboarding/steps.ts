/** The four onboarding steps, their order and their profile flags. Pure. */
import type { ProfileView } from '@nett/server/contracts.ts';

type Flags = ProfileView['onboarding'];
type StepFlag = keyof Flags['continued'];

/** `short` labels the stepper on phones, where four titles side by side would truncate. */
export const ONBOARDING_STEPS = [
  { key: 'accounts', title: 'Add your accounts', short: 'Accounts', flag: 'accountsDone' },
  { key: 'shortcut', title: 'Connect your iPhone', short: 'SMS', flag: 'shortcutDone' },
  { key: 'import', title: 'Import a statement', short: 'Statement', flag: 'firstImportDone' },
  { key: 'agent', title: 'Connect your agent', short: 'Agent', flag: 'agentDone' },
] as const satisfies readonly { key: string; title: string; short: string; flag: StepFlag }[];

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]['key'];

/**
 * The step a link names, else the first one the owner has not continued past, else the first.
 * Resumes from Continue, not from what exists: saving the first account must not jump ahead.
 */
export function currentStep(param: string | string[] | undefined, flags: Flags): OnboardingStep {
  const named = ONBOARDING_STEPS.find((s) => s.key === param);
  if (named !== undefined) return named.key;
  return (ONBOARDING_STEPS.find((s) => !flags.continued[s.flag]) ?? ONBOARDING_STEPS[0]).key;
}

export function nextStep(step: OnboardingStep): OnboardingStep | null {
  const at = ONBOARDING_STEPS.findIndex((s) => s.key === step);
  return ONBOARDING_STEPS[at + 1]?.key ?? null;
}

export function stepHref(step: OnboardingStep): `/onboarding?step=${OnboardingStep}` {
  return `/onboarding?step=${step}`;
}

export function onboardingProgress(flags: Flags): { done: number; total: number } {
  return { done: ONBOARDING_STEPS.filter((s) => flags[s.flag]).length, total: ONBOARDING_STEPS.length };
}

/**
 * Home offers setup until every step is done, or the owner said "not now". Never in the demo
 * workspace: it refuses devices and agent tokens, so two of the steps could never be finished.
 */
export function offerOnboarding(profile: Pick<ProfileView, 'onboarding' | 'isDemo'>): boolean {
  const flags = profile.onboarding;
  return !profile.isDemo && !flags.dismissed && ONBOARDING_STEPS.some((s) => !flags[s.flag]);
}
