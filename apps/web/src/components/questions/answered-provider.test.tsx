// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenQuestionCount } from '@/components/shell/open-question-count';
import { useAnsweredQuestions } from '@/lib/questions/answered';
import type { AnsweredQuestions } from '@/lib/questions/answered';
import { AnsweredProvider } from './answered-provider';

/** Hands the context out once rendered, so a test can answer and roll back like the stack does. */
function Grab({ onContext }: { onContext: (context: AnsweredQuestions) => void }) {
  const context = useAnsweredQuestions();
  useEffect(() => {
    onContext(context);
  });
  return null;
}

/** Keeps the latest context from Grab, for one test. */
function capture() {
  const latest: { current: AnsweredQuestions | null } = { current: null };
  const onContext = (context: AnsweredQuestions): void => {
    latest.current = context;
  };
  return { latest, onContext };
}

function setup(ids: readonly string[]) {
  const { latest, onContext } = capture();
  render(
    <AnsweredProvider>
      <Grab onContext={onContext} />
      <OpenQuestionCount ids={ids} variant="side" />
    </AnsweredProvider>,
  );
  return latest;
}

const Q3 = ['q1', 'q2', 'q3'] as const;
const Q1 = ['q1'] as const;

describe('the question badge, answered optimistically (S14)', () => {
  afterEach(() => {
    cleanup();
  });

  it('drops at once when a question is answered, and comes back when the answer fails', () => {
    const handle = setup(Q3);
    expect(screen.getByText('3')).toBeDefined();
    act(() => {
      handle.current?.hide(['q1']);
    });
    expect(screen.getByText('2')).toBeDefined();
    act(() => {
      handle.current?.restore('q1');
    });
    expect(screen.getByText('3')).toBeDefined();
  });

  it('disappears when nothing is left to ask', () => {
    const handle = setup(Q1);
    act(() => {
      handle.current?.hide(['q1']);
    });
    expect(screen.queryByText('1')).toBeNull();
    expect(screen.queryByText(/open/u)).toBeNull();
  });
});
