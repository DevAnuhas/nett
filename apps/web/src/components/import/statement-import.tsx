'use client';
import { useCallback, useState } from 'react';
import type { ImportStep } from '@/lib/actions/imports';
import type { StatementFiles } from '@/lib/import/statement-file';
import { ChooseAccount } from './choose-account';
import { LearnFormat } from './learn-format';
import { PdfPassword } from './pdf-password';
import { StatementDropzone } from './statement-dropzone';

type Problem = { title: string; message: string } | null;

interface Stepped {
  file: File;
  step: ImportStep;
  /** A locked PDF's password once typed: sent with every later step of this upload, kept nowhere else. */
  password: string | null;
}

/**
 * The import page's upload: the dropzone, or a step that keeps the file in the browser: a locked
 * PDF's password, the account a file that names none is for, or (while learning formats is on,
 * D-131) learning the file's layout. Back from a step is the dropzone again, and the password goes.
 */
export function StatementImport({
  initialProblem,
  files,
}: {
  initialProblem: Problem;
  files: StatementFiles;
}) {
  const [stepped, setStepped] = useState<Stepped | null>(null);
  const fromDropzone = useCallback((file: File, step: ImportStep) => {
    setStepped({ file, step, password: null });
  }, []);
  const fromPassword = useCallback((file: File, step: ImportStep, password: string) => {
    setStepped({ file, step, password });
  }, []);
  const back = useCallback(() => {
    setStepped(null);
  }, []);
  if (stepped === null) {
    return <StatementDropzone initialProblem={initialProblem} files={files} onStep={fromDropzone} />;
  }
  const { file, step, password } = stepped;
  if ('password' in step) {
    // Keyed by the attempt, so a wrong password starts the field empty.
    return (
      <PdfPassword
        key={step.password.wrong ? 'again' : 'first'}
        file={file}
        step={step.password}
        onStep={fromPassword}
        onCancel={back}
      />
    );
  }
  if ('learn' in step) {
    return <LearnFormat file={file} password={password} offer={step.learn} onCancel={back} />;
  }
  return (
    <ChooseAccount file={file} password={password} accounts={step.chooseAccount.accounts} onCancel={back} />
  );
}
