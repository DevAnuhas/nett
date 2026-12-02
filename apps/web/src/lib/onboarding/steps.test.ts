import { describe, expect, it } from 'vitest';
import type { ProfileView } from '@nett/server/contracts.ts';
import {
  ONBOARDING_STEPS,
  currentStep,
  nextStep,
  offerOnboarding,
  onboardingProgress,
  stepHref,
} from './steps';

type Flags = ProfileView['onboarding'];

const NONE: Flags = {
  accountsDone: false,
  shortcutDone: false,
  firstImportDone: false,
  agentDone: false,
  dismissed: false,
};
const ALL: Flags = {
  ...NONE,
  accountsDone: true,
  shortcutDone: true,
  firstImportDone: true,
  agentDone: true,
};

describe('currentStep', () => {
  it('honours a named step in the link', () => {
    expect(currentStep('import', NONE)).toBe('import');
  });

  it('otherwise starts at the first step not done yet', () => {
    expect(currentStep(undefined, NONE)).toBe('accounts');
    expect(currentStep(undefined, { ...NONE, accountsDone: true })).toBe('shortcut');
    expect(currentStep('nonsense', { ...NONE, accountsDone: true, shortcutDone: true })).toBe('import');
  });

  it('goes back to the start when everything is done', () => {
    expect(currentStep(undefined, ALL)).toBe('accounts');
  });
});

describe('nextStep and stepHref', () => {
  it('walks the four steps in order and then ends', () => {
    expect(nextStep('accounts')).toBe('shortcut');
    expect(nextStep('shortcut')).toBe('import');
    expect(nextStep('import')).toBe('agent');
    expect(nextStep('agent')).toBeNull();
  });

  it('links each step', () => {
    expect(stepHref('agent')).toBe('/onboarding?step=agent');
  });
});

describe('onboardingProgress and offerOnboarding', () => {
  it('counts finished steps out of four', () => {
    expect(onboardingProgress(NONE)).toStrictEqual({ done: 0, total: 4 });
    expect(onboardingProgress({ ...NONE, accountsDone: true, agentDone: true })).toStrictEqual({
      done: 2,
      total: 4,
    });
  });

  it('offers setup until every step is done or it is dismissed', () => {
    expect(offerOnboarding({ onboarding: NONE, isDemo: false })).toBe(true);
    expect(offerOnboarding({ onboarding: { ...NONE, accountsDone: true }, isDemo: false })).toBe(true);
    expect(offerOnboarding({ onboarding: ALL, isDemo: false })).toBe(false);
    expect(offerOnboarding({ onboarding: { ...NONE, dismissed: true }, isDemo: false })).toBe(false);
  });

  it('never offers setup in the demo workspace, which refuses devices and agents', () => {
    expect(offerOnboarding({ onboarding: NONE, isDemo: true })).toBe(false);
    expect(offerOnboarding({ onboarding: { ...NONE, accountsDone: true }, isDemo: true })).toBe(false);
  });
});

describe('step labels', () => {
  it('gives each step one short word for the phone stepper, distinct from the others', () => {
    const shorts = ONBOARDING_STEPS.map((s) => s.short);
    expect(shorts).toStrictEqual(['Accounts', 'SMS', 'Statement', 'Agent']);
    for (const s of ONBOARDING_STEPS) expect(s.short.length).toBeLessThan(s.title.length);
  });
});
