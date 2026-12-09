// @vitest-environment happy-dom
/**
 * A question's prompt, its detail and its answers keep each amount on one line: "Is Rs 30.00 of
 * it a fee?" never breaks after "Rs". The text, and each answer's accessible name, are unchanged.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { OptionButton } from '@/components/nett/option-button';
import { QuestionPrompt } from './question-prompt';

const PROMPT = 'Sampath took Rs 5,030.00 at an ATM on 26 Nov. Is Rs 30.00 of it a fee?';
const DETAIL = 'Sampath Savings, from an SMS. Its fee is usually Rs 30.00.';

function kept(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll('.whitespace-nowrap')].map((el) => el.textContent);
}

/** The paragraph whose whole text is `text`. */
function paragraph(text: string): HTMLElement {
  return screen.getByText((_, el) => el !== null && el.tagName === 'P' && el.textContent === text);
}

function noop(): void {
  // The answer is not what these tests look at.
}

describe('question amounts', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps the prompt’s amounts whole, and the heading’s text exactly the prompt', () => {
    render(<QuestionPrompt headingId="q" prompt={PROMPT} detail={DETAIL} flag={null} />);
    const heading = screen.getByRole('heading', { name: PROMPT });
    expect(heading.textContent).toBe(PROMPT);
    expect(kept(heading)).toStrictEqual(['Rs 5,030.00', 'Rs 30.00']);
  });

  it('keeps the detail’s amounts whole', () => {
    render(<QuestionPrompt headingId="q" prompt={PROMPT} detail={DETAIL} flag={null} />);
    const detail = paragraph(DETAIL);
    expect(kept(detail)).toStrictEqual(['Rs 30.00']);
  });

  it('keeps an answer’s amount whole, and its name the label', () => {
    render(<OptionButton label="Yes, Rs 30.00 is a fee" onClick={noop} />);
    const answer = screen.getByRole('button', { name: 'Yes, Rs 30.00 is a fee' });
    expect(kept(answer)).toStrictEqual(['Rs 30.00']);
  });
});
