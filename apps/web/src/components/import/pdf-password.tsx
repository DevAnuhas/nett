'use client';
import { useActionState, useCallback, useEffect, useRef, useState, useTransition } from 'react';
import type { ChangeEvent, KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { importStatementAction } from '@/lib/actions/imports';
import type { ImportStep, PasswordStep } from '@/lib/actions/imports';
import { ImportProblem } from './import-problem';
import { ImportProgress } from './import-progress';

/** The server action that imports; tests pass their own (components cannot mock modules). */
type ImportAction = typeof importStatementAction;

type Problem = { title: string; message: string } | null;

interface PdfPasswordProps {
  file: File;
  step: PasswordStep;
  /** The file opened, and the upload came back with its next step (kept with the password). */
  onStep: (file: File, step: ImportStep, password: string) => void;
  /** Back to the picker. */
  onCancel: () => void;
  importAction?: ImportAction;
}

/**
 * A locked PDF (docs/learned-formats.md §7.3): the person types its password, and the same file is
 * sent again with it. Nett uses it for this upload only. It is never offered for saving: the field
 * is no sign-in (autocomplete off, the password managers' ignore attributes), it sits in no form,
 * and it is sent by the Server Action, never a form submission a browser would treat as a sign-in.
 */
export function PdfPassword({
  file,
  step,
  onStep,
  onCancel,
  importAction = importStatementAction,
}: PdfPasswordProps) {
  const [password, setPassword] = useState('');
  const run = useCallback(
    async (_previous: Problem, formData: FormData): Promise<Problem> => {
      const result = await importAction(formData);
      // Success redirects to the result screen; the next step or a problem comes back.
      const typed = formData.get('pdfPassword');
      if (result.ok && typeof typed === 'string') onStep(file, result.data, typed);
      return result.ok ? null : { title: result.error.title, message: result.error.message };
    },
    [file, importAction, onStep],
  );
  const [problem, send, opening] = useActionState(run, null);
  const [, startTransition] = useTransition();
  // Each attempt mounts afresh (keyed by the parent), and the field comes back after the progress
  // screen: focus goes to it each time, so the person can type at once, and again.
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!opening) input.current?.focus();
  }, [opening]);
  const open = useCallback(() => {
    if (password === '') return;
    const data = new FormData();
    data.set('statement', file);
    data.set('pdfPassword', password);
    startTransition(() => {
      send(data);
    });
  }, [file, password, send]);
  const handleChange = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setPassword(event.currentTarget.value);
  }, []);
  const handleKey = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') open();
    },
    [open],
  );

  if (opening) return <ImportProgress file={file} />;
  return (
    <section
      aria-labelledby="password-heading"
      className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8"
    >
      <h2 id="password-heading" className="text-lg font-semibold">
        {file.name} is locked
      </h2>
      {/* A wrong password is announced as it comes back; the first ask is read with the field. */}
      <p
        id="pdf-password-message"
        role={step.wrong ? 'alert' : undefined}
        className="max-w-prose text-muted-foreground"
      >
        {step.message}
      </p>
      <Field>
        <FieldLabel htmlFor="pdf-password">PDF password</FieldLabel>
        <Input
          ref={input}
          id="pdf-password"
          type="password"
          value={password}
          onChange={handleChange}
          onKeyDown={handleKey}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={step.wrong}
          aria-describedby="pdf-password-message pdf-password-note"
          data-1p-ignore="true"
          data-lpignore="true"
          data-bwignore="true"
          data-form-type="other"
        />
        <FieldDescription id="pdf-password-note">Nett doesn’t keep it.</FieldDescription>
      </Field>
      {problem === null ? null : <ImportProblem title={problem.title} message={problem.message} />}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={open} disabled={password === ''}>
          Open
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Choose another file
        </Button>
      </div>
    </section>
  );
}
