'use client';
/**
 * Questions answered on this page before the server has caught up (UX review S14). The question
 * stack hides them as it answers (and restores one when its answer fails); the nav badge counts
 * the server's open ids minus these. Ids, not a count: once the refreshed server list drops an
 * answered question, nothing is subtracted twice.
 */
import { createContext, useContext } from 'react';

export interface AnsweredQuestions {
  hidden: ReadonlySet<string>;
  hide: (ids: readonly string[]) => void;
  restore: (id: string) => void;
}

function ignore(): void {
  // Outside the app shell there is no badge to keep in step.
}

const NONE: AnsweredQuestions = { hidden: new Set(), hide: ignore, restore: ignore };

export const AnsweredQuestionsContext = createContext<AnsweredQuestions>(NONE);

export function useAnsweredQuestions(): AnsweredQuestions {
  return useContext(AnsweredQuestionsContext);
}

/** Open questions the server listed, minus those answered here. */
export function openCount(ids: readonly string[], hidden: ReadonlySet<string>): number {
  return ids.filter((id) => !hidden.has(id)).length;
}
