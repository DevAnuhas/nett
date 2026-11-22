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

const NOT_CONTINUED: Flags['continued'] = {
  accountsDone: false,
  shortcutDone: false,
  firstImportDone: false,
  agentDone: false,
};
const NONE: Flags = { ...NOT_CONTINUED, dismissed: false, continued: NOT_CONTINUED };
const ALL: Flags = {
  ...NONE,
  accountsDone: true,
  shortcutDone: true,
  firstImportDone: true,
  agentDone: true,
};

/** Steps the owner left with Continue (which also makes them done). */
function continuedThrough(...keys: (keyof Flags['continued'])[]): Flags {
  const continued = { ...NOT_CONTINUED, ...Object.fromEntries(keys.map((k) => [k, true])) };
  return { ...NONE, ...continued, continued };
}

describe('currentStep', () => {
  it('honours a named step in the link', () => {
    expect(currentStep('import', NONE)).toBe('import');
  });

  it('otherwise resumes at the first step the owner has not continued past', () => {
    expect(currentStep(undefined, NONE)).toBe('accounts');
    expect(currentStep(undefined, continuedThrough('accountsDone'))).toBe('shortcut');
    expect(currentStep('nonsense', continuedThrough('accountsDone', 'shortcutDone'))).toBe('import');
  });

  it('stays on a step whose thing now exists until the owner continues (adding a second account)', () => {
    expect(currentStep(undefined, { ...NONE, accountsDone: true })).toBe('accounts');
    expect(currentStep(undefined, { ...ALL, continued: NOT_CONTINUED })).toBe('accounts');
  });

  it('goes back to the start once every step was continued past', () => {
    expect(
      currentStep(
        undefined,
        continuedThrough('accountsDone', 'shortcutDone', 'firstImportDone', 'agentDone'),
      ),
    ).toBe('accounts');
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
