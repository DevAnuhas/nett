'use client';
import { useCallback, useState } from 'react';
import type { ImportStep } from '@/lib/actions/imports';
import { ChooseAccount } from './choose-account';
import { LearnFormat } from './learn-format';
import { StatementDropzone } from './statement-dropzone';

type Problem = { title: string; message: string } | null;

/**
 * The import page's upload: the dropzone, or a step that keeps the file in the browser: choose the
 * account a file that names none is for, or (while learning formats is on, D-131) learn the file's
 * layout. Back from a step is the dropzone again.
 */
export function StatementImport({ initialProblem }: { initialProblem: Problem }) {
  const [step, setStep] = useState<{ file: File; step: ImportStep } | null>(null);
  const stepped = useCallback((file: File, next: ImportStep) => {
    setStep({ file, step: next });
  }, []);
  const back = useCallback(() => {
    setStep(null);
  }, []);
  if (step === null) return <StatementDropzone initialProblem={initialProblem} onStep={stepped} />;
  const { file, step: next } = step;
  if ('learn' in next) return <LearnFormat file={file} offer={next.learn} onCancel={back} />;
  return <ChooseAccount file={file} accounts={next.chooseAccount.accounts} onCancel={back} />;
}
