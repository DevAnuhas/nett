// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuestionGroup } from '@nett/server/contracts.ts';
import { GroupCard } from './group-card';

function cafe(): QuestionGroup {
  return {
    key: 'm:out:SAMPLE CAFE',
    label: 'SAMPLE CAFE',
    kind: 'categorize',
    count: 41,
    total: { minor: 1_845_025, currency: 'LKR' },
    firstDate: '2026-08-02',
    lastDate: '2026-11-28',
    options: [
      { id: 'a', label: 'Groceries', action: { type: 'categorize', categoryId: 'c1' }, rulable: true },
      { id: 'b', label: 'Eating out', action: { type: 'categorize', categoryId: 'c2' }, rulable: true },
      { id: 'v', label: 'Didn’t happen', action: { type: 'void', reason: 'x' }, rulable: false },
      { id: 'other', label: 'Something else', action: { type: 'something_else' }, rulable: false },
    ],
    bestOptionId: 'b',
    representativeQuestionId: 'q1',
    sample: [],
  };
}

/** A button's accessible name: its aria-label when it has one (OptionButton), else its text. */
function nameOf(button: HTMLElement): string | null {
  return button.getAttribute('aria-label') ?? button.textContent;
}

describe('<GroupCard> (contracts §C)', () => {
  afterEach(() => {
    cleanup();
  });

  it('is an article named by the merchant, saying how often, how much and when', () => {
    render(
      <GroupCard
        group={cafe()}
        today="2026-12-03"
        onChoose={vi.fn<() => void>()}
        onSomethingElse={vi.fn<() => void>()}
      />,
    );
    const card = screen.getByRole('article', { name: 'SAMPLE CAFE' });
    expect(card.textContent).toContain('41 times · Rs 18,450 · Aug–Nov');
  });

  it('offers the best guess first and only answers a rule can follow, then Something else', () => {
    render(
      <GroupCard
        group={cafe()}
        today="2026-12-03"
        onChoose={vi.fn<() => void>()}
        onSomethingElse={vi.fn<() => void>()}
      />,
    );
    const names = within(screen.getByRole('article'))
      .getAllByRole('button')
      .map((b) => nameOf(b));
    expect(names).toStrictEqual(['Eating out', 'Groceries', 'Something else']);
  });

  it('answers the whole group with one tap, or opens Something else for it', () => {
    const group = cafe();
    const onChoose = vi.fn<(g: QuestionGroup, optionId: string) => void>();
    const onSomethingElse = vi.fn<(g: QuestionGroup) => void>();
    render(
      <GroupCard group={group} today="2026-12-03" onChoose={onChoose} onSomethingElse={onSomethingElse} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Eating out' }));
    expect(onChoose).toHaveBeenCalledWith(group, 'b');
    fireEvent.click(screen.getByRole('button', { name: 'Something else' }));
    expect(onSomethingElse).toHaveBeenCalledWith(group);
  });
});
