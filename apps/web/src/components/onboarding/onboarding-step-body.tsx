import { ShortcutGuideContent } from '@/components/shortcut/shortcut-guide-content';
import type { OnboardingStep } from '@/lib/onboarding/steps';
import { AccountsStep } from './accounts-step';
import { AgentStep } from './agent-step';
import { ImportStep } from './import-step';

interface OnboardingStepBodyProps {
  step: OnboardingStep;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Each step reuses the real screen's parts: the Shortcut guide, the import dropzone, agent tokens. */
export function OnboardingStepBody({ step, searchParams }: OnboardingStepBodyProps) {
  if (step === 'accounts') return <AccountsStep />;
  if (step === 'shortcut') return <ShortcutGuideContent searchParams={searchParams} />;
  if (step === 'import') return <ImportStep searchParams={searchParams} />;
  return <AgentStep />;
}
