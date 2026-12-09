'use client';
import { useActionState, useCallback, useMemo, useState, useTransition } from 'react';
import { Select } from '@/components/nett/select';
import { Button } from '@/components/ui/button';
import { learnStatementAction } from '@/lib/actions/imports';
import type { ImportStep } from '@/lib/actions/imports';
import { ImportProblem } from './import-problem';
import { ImportProgress } from './import-progress';

type Problem = { title: string; message: string } | null;

/** The server action that learns a layout; tests pass their own (components cannot mock modules). */
type LearnAction = typeof learnStatementAction;

export type LearnFormatOffer = ImportStep['learn'];

interface LearnFormatProps {
  file: File;
  offer: LearnFormatOffer;
  /** Back to the picker. */
  onCancel: () => void;
  learnAction?: LearnAction;
}

/**
 * A file no plug-in and no saved layout reads (D-131): Nett offers to learn its layout once, says
 * what goes to OpenAI, and asks which account it is for. Shown only while learning is on.
 */
export function LearnFormat({ file, offer, onCancel, learnAction = learnStatementAction }: LearnFormatProps) {
  const [accountId, setAccountId] = useState<string | null>(
    offer.accounts.length === 1 ? (offer.accounts[0]?.id ?? null) : null,
  );
  const learn = useCallback(
    async (_previous: Problem, formData: FormData): Promise<Problem> => {
      const result = await learnAction(formData);
      // Success redirects to the result screen; only problems come back here.
      return result.ok ? null : { title: result.error.title, message: result.error.message };
    },
    [learnAction],
  );
  const [problem, send, learning] = useActionState(learn, null);
  const options = useMemo(
    () => offer.accounts.map((a) => ({ value: a.id, label: a.name })),
    [offer.accounts],
  );
  const [, startTransition] = useTransition();
  const start = useCallback(() => {
    if (accountId === null) return;
    const data = new FormData();
    data.set('statement', file);
    data.set('accountId', accountId);
    startTransition(() => {
      send(data);
    });
  }, [accountId, file, send]);

  if (learning) return <ImportProgress file={file} stage="learn" />;

  return (
    <section
      aria-labelledby="learn-heading"
      className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8"
    >
      <h2 id="learn-heading" className="text-lg font-semibold">
        Nett hasn’t read this layout before
      </h2>
      <p className="max-w-prose text-muted-foreground">
        Nett can learn it once with AI, then read this bank’s files by itself. It sends the column headings
        and the first few rows with every digit replaced, so no amount, balance, date or account number leaves
        Nett. Then it checks every row of {file.name} before anything is imported.
      </p>
      {offer.accounts.length === 0 ? (
        <p>Add the account this statement is for in Settings, then import the file again.</p>
      ) : (
        <Select
          label="Which account is this statement for?"
          options={options}
          value={accountId}
          onValueChange={setAccountId}
          placeholder="Choose an account"
        />
      )}
      {problem === null ? null : <ImportProblem title={problem.title} message={problem.message} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={start} disabled={accountId === null}>
          Learn this layout
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Choose another file
        </Button>
      </div>
    </section>
  );
}
