'use client';

import { useCallback, useRef, useState, useTransition } from 'react';
import type { ChangeEvent, SubmitEvent } from 'react';
import type { ExplainResult } from '@nett/server/contracts-ai.ts';
import { answerProposalAction, explainQuestionAction } from '@/lib/actions/ai';

export function useProposalWords(questionId: string | null) {
  const [text, setText] = useState('');
  const [explanation, setExplanation] = useState<ExplainResult | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [, startRequest] = useTransition();
  const request = useRef(0);
  const followUp = explanation?.followUp ?? null;

  const send = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (questionId === null || waiting || text.trim().length === 0) return;
      request.current += 1;
      const run = request.current;
      setWaiting(true);
      setProblem(null);
      startRequest(async () => {
        try {
          const answer = await (followUp === null || explanation === null
            ? explainQuestionAction({ id: questionId, text })
            : answerProposalAction({ id: explanation.proposalId, version: explanation.version, text }));
          if (request.current !== run) return;
          setWaiting(false);
          if (!answer.ok) {
            if (answer.error.code === 'conflict' || answer.error.code === 'not_found') setExplanation(null);
            setProblem(answer.error.message);
            return;
          }
          setExplanation(answer.data);
          if (answer.data.followUp !== null) setText('');
          if (!answer.data.understood && answer.data.followUp === null) {
            setProblem('Nett couldn’t work this out. Use the answers below or change your explanation.');
          }
        } catch {
          if (request.current !== run) return;
          setWaiting(false);
          setProblem('Nett couldn’t work this out just now. Your words are still here.');
        }
      });
    },
    [explanation, followUp, questionId, text, waiting],
  );

  const cancel = useCallback(() => {
    request.current += 1;
    setWaiting(false);
    setProblem('Nett may still finish this request. Your words are still here.');
  }, []);
  const change = useCallback((event: ChangeEvent<HTMLTextAreaElement>) => {
    setText(event.currentTarget.value);
  }, []);
  const reset = useCallback(() => {
    request.current += 1;
    setWaiting(false);
    setText('');
    setExplanation(null);
    setProblem(null);
  }, []);

  return { text, explanation, followUp, waiting, problem, setProblem, send, cancel, change, reset };
}
