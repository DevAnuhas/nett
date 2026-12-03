// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuestionGroup } from '@nett/server/contracts.ts';
import type { GroupActions } from '@/lib/questions/use-group-answers';
import { GroupList } from './group-list';

function cafe(): QuestionGroup {
  return {
    key: 'm:out:SAMPLE CAFE',
    label: 'SAMPLE CAFE',
    kind: 'categorize',
    count: 2,
    total: { minor: 170_000, currency: 'LKR' },
    firstDate: '2026-11-02',
    lastDate: '2026-11-28',
    options: [
      { id: 'a', label: 'Eating out', action: { type: 'categorize', categoryId: 'c1' }, rulable: true },
      { id: 'other', label: 'Something else', action: { type: 'something_else' }, rulable: false },
    ],
    bestOptionId: 'a',
    representativeQuestionId: 'q1',
    sample: [],
  };
}

/** Server actions that answer at once, as the real ones would for this group. */
function fakeActions(): GroupActions {
  return {
    answer: vi.fn<GroupActions['answer']>(async () => ({
      ok: true,
      data: {
        groupKey: 'm:out:SAMPLE CAFE',
        rule: { id: 'r1', summary: 'Merchant is SAMPLE CAFE → Eating out' },
        resolvedQuestionIds: ['q1', 'q2'],
        transactionIds: ['t1', 't2'],
      },
    })),
    undo: vi.fn<GroupActions['undo']>(async () => ({
      ok: true,
      data: { ruleId: 'r1', revertedTransactionIds: ['t1', 't2'] },
    })),
  };
}

const NO_GROUPS: readonly QuestionGroup[] = [];

describe('<GroupList> (the Questions page)', () => {
  afterEach(() => {
    cleanup();
  });

  it('keeps "Teach nett: N of N" after the last group, when the refreshed queue has no groups left', async () => {
    const actions = fakeActions();
    const groups = [cafe()];
    const page = (
      list: readonly QuestionGroup[],
      progress: { taught: number; total: number } | null,
    ): React.JSX.Element => (
      <GroupList
        groups={list}
        progress={progress}
        picker={null}
        today="2026-12-03"
        variant="page"
        actions={actions}
      />
    );
    const { rerender } = render(page(groups, { taught: 4, total: 5 }));
    expect(screen.getByRole('heading', { name: 'Teach nett: 4 of 5 merchants' })).toBeDefined();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Eating out' }));
    });
    expect(screen.getByRole('heading', { name: 'Teach nett: 5 of 5 merchants' })).toBeDefined();
    // answerGroupAction refreshes the page: the server now has no groups and no progress.
    rerender(page(NO_GROUPS, null));
    expect(screen.getByRole('heading', { name: 'Teach nett: 5 of 5 merchants' })).toBeDefined();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
  });

  it('shows nothing when there are no groups, no progress, and nothing was answered here', () => {
    const { container } = render(
      <GroupList
        groups={NO_GROUPS}
        progress={null}
        picker={null}
        today="2026-12-03"
        variant="page"
        actions={fakeActions()}
      />,
    );
    expect(container.textContent).toBe('');
  });
});
