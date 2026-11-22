'use client';
import { useCallback, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { AnsweredQuestionsContext } from '@/lib/questions/answered';

/** Holds the questions answered on this page, for the badge (S14). In the app shell. */
export function AnsweredProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const hide = useCallback((ids: readonly string[]) => {
    setHidden((current) => new Set([...current, ...ids]));
  }, []);
  const restore = useCallback((id: string) => {
    setHidden((current) => new Set([...current].filter((h) => h !== id)));
  }, []);
  const value = useMemo(() => ({ hidden, hide, restore }), [hidden, hide, restore]);
  return <AnsweredQuestionsContext value={value}>{children}</AnsweredQuestionsContext>;
}
