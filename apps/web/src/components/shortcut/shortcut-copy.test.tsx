// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { SHORTCUT_NAME } from '@/lib/shortcut/file';
import { AutomationSteps } from './automation-steps';
import { CheckStep } from './check-step';
import { MessageAutomation } from './message-automation';

/**
 * The Connect your iPhone copy says what is true: the shortcut stops on one-time codes and only
 * sends texts that look like a bank alert, and Nett keeps only real alerts. A personal text can
 * look like one, so nothing claims that personal messages "never leave" the phone.
 */
function textOf(node: Parameters<typeof render>[0]): string {
  const { container } = render(node);
  return (container.textContent ?? '').replaceAll(/\s+/gu, ' ');
}

const BANKS = ['Sample Bank'] as const;
const DEVICE = { id: '0b3f1c2e-0010-4000-8000-0000000000b1', name: 'iPhone' } as const;
const DEVICES = [DEVICE] as const;

function ignoreSelect(): void {
  // The check step's device picker is not under test here.
}

/** The iOS 26 steps' region, found through the button that controls it. */
function ios26Region(): HTMLElement {
  const id = screen.getByRole('button', { name: 'On iOS 26?' }).getAttribute('aria-controls') ?? '';
  const region = document.querySelector<HTMLElement>(`[id="${id}"]`);
  if (region === null) throw new Error('the iOS 26 button controls nothing');
  return region;
}

describe('what the Shortcut guide promises', () => {
  afterEach(() => {
    cleanup();
  });

  it('says the shortcut only sends texts that look like a bank alert, and never that nothing else leaves', () => {
    const text = textOf(<MessageAutomation />);
    expect(text).toContain(
      'The shortcut stops on one-time codes and only sends texts that look like a bank alert. Nett keeps only real alerts and never stores anything else.',
    );
    expect(text).not.toMatch(/never leave/iu);
  });

  // An imported trigger arrives with Automation off and Confirm Before Run on (seen on import).
  it('turns the trigger on for iOS 27: Automation on, Confirm Before Run off, running when locked', () => {
    const text = textOf(<MessageAutomation />);
    expect(text).toContain(`Open Shortcuts, tap Library, then ${SHORTCUT_NAME}.`);
    expect(text).toContain(
      'the small › at the end of the first line, “When I receive a message where” (not the ×)',
    );
    expect(text).toContain('Turn Automation on and Confirm Before Run off.');
    expect(text).toContain('turn on Allow Running When Locked');
    expect(text).not.toMatch(/leave Confirm Before Run off/iu);
  });

  it('says each step in numbered words, with no drawing of the Shortcuts app', () => {
    // The owner's rule: no illustration Nett draws itself. Real screenshots may come later.
    const { container } = render(<MessageAutomation />);
    const steps = container.querySelector('ol');
    expect(steps?.className.split(' ')).toContain('list-decimal');
    expect(steps?.querySelectorAll(':scope > li')).toHaveLength(5);
    expect(steps?.querySelector('svg')).toBeNull();
  });

  it('keeps the iOS 26 automation behind a collapsed “On iOS 26?” button', async () => {
    const user = userEvent.setup();
    render(<MessageAutomation />);
    const button = screen.getByRole('button', { name: 'On iOS 26?' });
    expect([button.getAttribute('aria-expanded'), ios26Region().hidden]).toStrictEqual(['false', true]);
    await user.click(button);
    expect([button.getAttribute('aria-expanded'), ios26Region().hidden]).toStrictEqual(['true', false]);
    expect(within(ios26Region()).getByText(/type one space in/u).textContent).toBe(
      'Choose Message, and type one space in Message Contains.',
    );
    expect(within(ios26Region()).getByText(/That is the whole automation/u).textContent).toBe(
      `Choose ${SHORTCUT_NAME}. That is the whole automation.`,
    );
  });

  it('asks for one test by hand, so iOS’s one-time Allow question is answered before the first alert', () => {
    const text = textOf(
      <CheckStep
        devices={DEVICES}
        device={DEVICE}
        onSelect={ignoreSelect}
        timeZone="Asia/Colombo"
        noDevice="Add the Nett Shortcut in step 1 first."
        ingestHost="project.example.test"
      />,
    );
    expect(text).toContain(
      `The first time it sends, iOS asks whether ${SHORTCUT_NAME} may connect to project.example.test. Tap Send a test now and choose Always Allow, so your first bank alert does not wait on that question.`,
    );
  });

  it('builds the trigger by hand on iOS 27, with iOS 26 in one line', () => {
    const text = textOf(
      <ol>
        <AutomationSteps
          banks={BANKS}
          alertPattern="(?i)alert"
          cleanupPattern="(?i)footer"
          codePattern="(?i)code"
          ingestUrl="https://project.example.test/functions/v1/ingest"
          token={null}
        />
      </ol>,
    );
    expect(text).toContain('“When I receive a message where Message contains”');
    expect(text).toContain('keep Automation on and turn Confirm Before Run off');
    expect(text).toContain(
      'On iOS 26: in the Automation tab tap +, choose Message, type one space in Message Contains',
    );
  });

  it('makes no such claim in the hand-built steps either', () => {
    const text = textOf(
      <ol>
        <AutomationSteps
          banks={BANKS}
          alertPattern="(?i)alert"
          cleanupPattern="(?i)footer"
          codePattern="(?i)code"
          ingestUrl="https://project.example.test/functions/v1/ingest"
          token={null}
        />
      </ol>,
    );
    expect(text).not.toMatch(/never leave/iu);
    expect(text).toContain('Texts that do not look like a bank alert stop here.');
  });
});
