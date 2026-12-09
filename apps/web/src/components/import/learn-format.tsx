'use client';
import { useActionState, useCallback, useState, useTransition } from 'react';
import { LEARNING_SENT } from '@nett/core/ai-disclosure.ts';
import { Button } from '@/components/ui/button';
import { learnStatementAction } from '@/lib/actions/imports';
import type { ImportStep } from '@/lib/actions/imports';
import { AccountSelect, onlyAccount } from './account-select';
import { ImportProblem } from './import-problem';
import { ImportProgress } from './import-progress';

/** The server action that learns a layout; tests pass their own (components cannot mock modules). */
type LearnAction = typeof learnStatementAction;

export type LearnFormatOffer = Extract<ImportStep, { learn: unknown }>['learn'];

type DateOrder = 'day_first' | 'month_first';

interface LearnState {
  problem: { title: string; message: string } | null;
  /** The dates read two ways: ask day first or month first, then learn again with the answer. */
  chooseDates: boolean;
}

const START: LearnState = { problem: null, chooseDates: false };

interface LearnFormatProps {
  file: File;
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
export function LearnFormat({ file, offer, onCancel, learnAction = learnStatementAction }: LearnFormatProps) {
  const [accountId, setAccountId] = useState<string | null>(onlyAccount(offer.accounts));
  const learn = useCallback(
    async (_previous: LearnState, formData: FormData): Promise<LearnState> => {
      const result = await learnAction(formData);
      // Success redirects to the result screen; a date question or a problem comes back here.
      if (result.ok) return { problem: null, chooseDates: result.data.chooseDates };
      return { problem: { title: result.error.title, message: result.error.message }, chooseDates: false };
    },
    [learnAction],
  );
  const [state, send, learning] = useActionState(learn, START);
  const [, startTransition] = useTransition();
  const start = useCallback(
    (dateOrder?: DateOrder) => {
      if (accountId === null) return;
      const data = new FormData();
      data.set('statement', file);
      data.set('accountId', accountId);
      if (offer.relearn) data.set('relearn', '1');
      if (dateOrder !== undefined) data.set('dateOrder', dateOrder);
      startTransition(() => {
        send(data);
      });
    },
    [accountId, file, offer.relearn, send],
  );
  const learnNow = useCallback(() => {
    start();
  }, [start]);
  const dayFirst = useCallback(() => {
    start('day_first');
  }, [start]);
  const monthFirst = useCallback(() => {
    start('month_first');
  }, [start]);

  if (learning) return <ImportProgress file={file} stage="learn" />;

  if (state.chooseDates) {
    return (
      <section
        aria-labelledby="dates-heading"
        className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8"
      >
        <h2 id="dates-heading" className="text-lg font-semibold">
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
