// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AnsweredProvider } from '@/components/questions/answered-provider';
import { NAV_ITEMS } from '@/lib/nav';
import { NavLink } from './nav-link';
import { OpenQuestionCount } from './open-question-count';

const QUESTIONS = NAV_ITEMS.find((item) => item.icon === 'questions');
const SEVEN = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7'] as const;

/**
 * The link's text as Chrome joins inline content for its name: text nodes run together, with no
 * space added between elements, skipping aria-hidden parts. What "7 openQuestions" came from.
 */
function joinedName(node: Node): string {
  if (node instanceof Element && node.getAttribute('aria-hidden') === 'true') return '';
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
  return [...node.childNodes].map((child) => joinedName(child)).join('');
}

function spoken(link: HTMLElement): string {
  return joinedName(link).replaceAll(/\s+/gu, ' ').trim();
}

function renderLink(variant: 'tab' | 'side') {
  if (QUESTIONS === undefined) throw new Error('no Questions nav item');
  render(
    <AnsweredProvider>
      <NavLink item={QUESTIONS} variant={variant} active={false}>
        <OpenQuestionCount ids={SEVEN} variant={variant} />
      </NavLink>
    </AnsweredProvider>,
  );
}

describe('the Questions nav link with open questions', () => {
  afterEach(() => {
    cleanup();
  });

  it('is named with the count apart from the label in the tab bar', () => {
    renderLink('tab');
    expect(spoken(screen.getByRole('link'))).toBe('(7 open) Questions');
    expect(screen.getByRole('link', { name: '(7 open) Questions' })).toBeDefined();
  });

  it('is named with the count apart from the label in the sidebar', () => {
    renderLink('side');
    expect(spoken(screen.getByRole('link'))).toBe('Questions (7 open)');
    expect(screen.getByRole('link', { name: 'Questions (7 open)' })).toBeDefined();
  });
});
