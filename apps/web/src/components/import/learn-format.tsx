'use client';
import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { LEARNING_SENT } from '@nett/core/ai-disclosure.ts';
import { Button } from '@/components/ui/button';
import { learnStatementAction } from '@/lib/actions/imports';
import type { ImportStep, LearnStep } from '@/lib/actions/imports';
import { AccountSelect, onlyAccount } from './account-select';
import { ImportProblem } from './import-problem';
import { ImportProgress } from './import-progress';

/** The server action that learns a layout; tests pass their own (components cannot mock modules). */
type LearnAction = typeof learnStatementAction;

export type LearnFormatOffer = Extract<ImportStep, { learn: unknown }>['learn'];

type DateOrder = 'day_first' | 'month_first';

/** What the person answered so far; every later attempt sends all of it. */
interface Answers {
  dateOrder?: DateOrder;
  cardOwed?: 'yes' | 'no';
}

interface LearnState {
  problem: { title: string; message: string } | null;
  /** A question learning put to the person, answered by learning again with the answer. */
  ask: LearnStep | null;
}

const START: LearnState = { problem: null, ask: null };

interface LearnFormatProps {
  file: File;
  /** A locked PDF's password, kept in memory for this upload only. */
  password: string | null;
  offer: LearnFormatOffer;
  /** Back to the picker. */
  onCancel: () => void;
  learnAction?: LearnAction;
}

/**
 * A file no plug-in reads and no saved layout reads cleanly (D-131): Nett offers to learn its
 * layout once (or again, when the saved one now fails a check), says what goes to OpenAI in the
 * disclosure's own words, and asks which account it is for. When the dates read two ways it asks
 * day first or month first, and code checks the answer. Shown only while learning is on.
 */
export function LearnFormat({
  file,
  password,
  offer,
  onCancel,
  learnAction = learnStatementAction,
}: LearnFormatProps) {
  const [accountId, setAccountId] = useState<string | null>(onlyAccount(offer.accounts));
  const learn = useCallback(
    async (_previous: LearnState, formData: FormData): Promise<LearnState> => {
      const result = await learnAction(formData);
      // Success redirects to the result screen; a question or a problem comes back here.
      if (result.ok) return { problem: null, ask: result.data };
      return { problem: { title: result.error.title, message: result.error.message }, ask: null };
    },
    [learnAction],
  );
  const [state, send, learning] = useActionState(learn, START);
  // A question replaces the progress view: focus goes to it, so a screen reader reads it next.
  const question = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (state.ask !== null) question.current?.focus();
  }, [state.ask]);
  const [, startTransition] = useTransition();
  const [answered, setAnswered] = useState<Answers>({});
  const start = useCallback(
    (next: Answers) => {
      if (accountId === null) return;
      const answers = { ...answered, ...next };
      setAnswered(answers);
      const data = new FormData();
      data.set('statement', file);
      data.set('accountId', accountId);
      if (offer.relearn) data.set('relearn', '1');
      if (answers.dateOrder !== undefined) data.set('dateOrder', answers.dateOrder);
      if (answers.cardOwed !== undefined) data.set('cardOwed', answers.cardOwed);
      if (password !== null) data.set('pdfPassword', password);
      startTransition(() => {
        send(data);
      });
    },
    [accountId, answered, file, offer.relearn, password, send],
  );
  const learnNow = useCallback(() => {
    start({});
  }, [start]);
  const dayFirst = useCallback(() => {
    start({ dateOrder: 'day_first' });
  }, [start]);
  const monthFirst = useCallback(() => {
    start({ dateOrder: 'month_first' });
  }, [start]);
  const owed = useCallback(() => {
    start({ cardOwed: 'yes' });
  }, [start]);
  const notOwed = useCallback(() => {
    start({ cardOwed: 'no' });
  }, [start]);

  if (learning) return <ImportProgress file={file} stage="learn" />;

  if (state.ask !== null && 'chooseOwed' in state.ask) {
    return (
      <section
        aria-labelledby="owed-heading"
        className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8"
      >
        <h2 id="owed-heading" ref={question} tabIndex={-1} className="text-lg font-semibold">
          {state.ask.chooseOwed.question}
        </h2>
        <p className="max-w-prose text-muted-foreground">
          Card statements print a balance either as what you owe or as what is in your favour, and {file.name}{' '}
          doesn’t say which. Nett asks once for this layout and checks every row against your answer before
          anything is imported.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={owed}>
            Yes, I owe this
          </Button>
          <Button type="button" onClick={notOwed}>
            No, I don’t owe this
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>
            Choose another file
          </Button>
        </div>
      </section>
    );
  }

  if (state.ask !== null && 'chooseDates' in state.ask) {
    return (
      <section
        aria-labelledby="dates-heading"
        className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8"
      >
        <h2 id="dates-heading" ref={question} tabIndex={-1} className="text-lg font-semibold">
          How does {file.name} write its dates?
        </h2>
        <p className="max-w-prose text-muted-foreground">
          Every date in it reads both ways, as 03/04 can be 3 April or 4 March. Nett checks every row against
          your answer before anything is imported.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={dayFirst}>
            Day first (31/12)
          </Button>
          <Button type="button" onClick={monthFirst}>
            Month first (12/31)
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>
            Choose another file
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="learn-heading"
      className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8"
    >
      <h2 id="learn-heading" className="text-lg font-semibold">
        {offer.relearn
          ? 'This file doesn’t check out with the layout Nett learned'
          : 'Nett hasn’t read this layout before'}
      </h2>
      <p className="max-w-prose text-muted-foreground">
        Nett can learn it with AI, then read this bank’s files by itself, checking every row of {file.name}{' '}
        before anything is imported.
      </p>
      <p className="max-w-prose text-muted-foreground">{LEARNING_SENT.statements}</p>
      <AccountSelect accounts={offer.accounts} value={accountId} onValueChange={setAccountId} />
      {state.problem === null ? null : (
        <ImportProblem title={state.problem.title} message={state.problem.message} />
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={learnNow} disabled={accountId === null}>
          {offer.relearn ? 'Learn this layout again' : 'Learn this layout'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Choose another file
        </Button>
      </div>
    </section>
  );
}
