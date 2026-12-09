'use client';
import { useActionState, useCallback, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { importStatementAction } from '@/lib/actions/imports';
import { AccountSelect, onlyAccount } from './account-select';
import type { AccountChoice } from './account-select';
import { ImportProblem } from './import-problem';
import { ImportProgress } from './import-progress';

type Problem = { title: string; message: string } | null;

/** The server action that imports; tests pass their own (components cannot mock modules). */
type ImportAction = typeof importStatementAction;

/**
 * A file that does not say which account it is for (a layout Nett learned that prints no account
 * number): the person chooses, and the same file is imported into that account. Never a guess.
 */
export function ChooseAccount({
  file,
  password,
  accounts,
  onCancel,
  importAction = importStatementAction,
}: {
  file: File;
  /** A locked PDF's password, kept in memory for this upload only. */
  password: string | null;
  accounts: readonly AccountChoice[];
  onCancel: () => void;
  importAction?: ImportAction;
}) {
  const [accountId, setAccountId] = useState<string | null>(onlyAccount(accounts));
  const run = useCallback(
    async (_previous: Problem, formData: FormData): Promise<Problem> => {
      const result = await importAction(formData);
      return result.ok ? null : { title: result.error.title, message: result.error.message };
    },
    [importAction],
  );
  const [problem, send, importing] = useActionState(run, null);
  const [, startTransition] = useTransition();
  const start = useCallback(() => {
    if (accountId === null) return;
    const data = new FormData();
    data.set('statement', file);
    data.set('accountId', accountId);
    if (password !== null) data.set('pdfPassword', password);
    startTransition(() => {
      send(data);
    });
  }, [accountId, file, password, send]);

  if (importing) return <ImportProgress file={file} />;
  return (
    <section
      aria-labelledby="choose-heading"
      className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8"
    >
      <h2 id="choose-heading" className="text-lg font-semibold">
        Which account is this statement for?
      </h2>
      <p className="max-w-prose text-muted-foreground">
        {file.name} doesn’t say which account it is for, so Nett asks instead of guessing.
      </p>
      <AccountSelect accounts={accounts} value={accountId} onValueChange={setAccountId} />
      {problem === null ? null : <ImportProblem title={problem.title} message={problem.message} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={start} disabled={accountId === null}>
          Import into this account
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Choose another file
        </Button>
      </div>
    </section>
  );
}
