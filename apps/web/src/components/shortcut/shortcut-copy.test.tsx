// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AutomationSteps } from './automation-steps';
import { MessageAutomation } from './message-automation';

/**
 * The Connect your iPhone copy says what is true: the shortcut stops on one-time codes and only
 * sends texts that look like a bank alert, and nett keeps only real alerts. A personal text can
 * look like one, so nothing claims that personal messages "never leave" the phone.
 */
function textOf(node: Parameters<typeof render>[0]): string {
  const { container } = render(node);
  return (container.textContent ?? '').replaceAll(/\s+/gu, ' ');
}

const BANKS = ['Sample Bank'] as const;

describe('what the Shortcut guide promises', () => {
  afterEach(() => {
    cleanup();
  });

  it('says the shortcut only sends texts that look like a bank alert, and never that nothing else leaves', () => {
    const text = textOf(<MessageAutomation />);
    expect(text).toContain(
      'The shortcut stops on one-time codes and only sends texts that look like a bank alert. nett keeps only real alerts and never stores anything else.',
    );
    expect(text).not.toMatch(/never leave/iu);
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
