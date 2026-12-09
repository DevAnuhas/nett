// @vitest-environment happy-dom
/**
 * Every field that says something about itself (a hint, an error, a refusal, a read-back) is read
 * with the field (aria-describedby), not only shown or announced once: sign-in, fast add and adding
 * a person. Plan's fields are in plan/forms/field-wiring.test.tsx; the shared primitives in
 * nett/field-descriptions.test.tsx.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodeField } from '@/components/auth/code-field';
import { EmailField } from '@/components/auth/email-field';
import { FastAddAmount } from '@/components/fast-add/fast-add-amount';
import { AddPersonSheet } from '@/components/people/add-person-sheet';
import { focusReturned, stubViewport } from '@/lib/testing/sheet';

const REFUSED = { text: 'That code is not right. Check it and try again.', final: true };
const UNDERSTOOD = { minor: 85_000, description: 'lunch' };

function noop(): void {
  // What the field does with its value is not what these tests look at.
}

/** The text of everything that describes `control`, in order. */
function description(control: HTMLElement): string[] {
  return (control.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.querySelector(`[id="${id}"]`)?.textContent ?? `missing ${id}`);
}

describe('fields read what they say about themselves', () => {
  afterEach(async () => {
    cleanup();
    await focusReturned();
    vi.unstubAllGlobals();
  });

  it('sign-in email: its refusal', () => {
    render(
      <EmailField value="someone@" onChange={noop} error="Enter an email address like you@example.com" />,
    );
    const field = screen.getByRole('textbox', { name: 'Email' });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(description(field)).toStrictEqual(['Enter an email address like you@example.com']);
  });

  it('sign-in code: why the code was refused, read once', () => {
    render(<CodeField value="123456" onChange={noop} focusFirst={false} refused={REFUSED} />);
    // What a screen reader reads: the accessible description (the notice's shown copy is hidden
    // from it, so the words are read once), not the text on the page.
    expect(
      screen.getByRole('textbox', { name: 'Code', description: REFUSED.text }).getAttribute('aria-invalid'),
    ).toBe('true');
  });

  it('sign-in code: nothing while no code was refused', () => {
    render(<CodeField value="" onChange={noop} focusFirst={false} refused={null} />);
    expect(screen.getByRole('textbox', { name: 'Code' }).hasAttribute('aria-describedby')).toBe(false);
  });

  it('fast add: the amount it understood', () => {
    render(
      <FastAddAmount text="850 lunch" parsed={UNDERSTOOD} currency="LKR" direction="out" onText={noop} />,
    );
    expect(description(screen.getByRole('textbox', { name: 'Amount and what for' }))).toStrictEqual([
      'Rs 850.00, lunch',
    ]);
  });

  it('add a person: the bank description’s hint', async () => {
    stubViewport(true);
    render(<AddPersonSheet />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add person' }));
    });
    expect(description(screen.getByRole('textbox', { name: 'Bank description contains' }))).toStrictEqual([
      'Optional. How their name appears on your statement. Money from them then settles what they owe without asking.',
    ]);
  });
});
