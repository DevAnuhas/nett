'use client';
import { useCallback, useState } from 'react';
import { LearnFormat } from './learn-format';
import type { LearnFormatOffer } from './learn-format';
import { StatementDropzone } from './statement-dropzone';

type Problem = { title: string; message: string } | null;

/**
 * The import page's upload: the dropzone, or, for a file nothing reads yet while learning formats
 * is on (D-131), the offer to learn its layout. Back from the offer is the dropzone again.
 */
export function StatementImport({ initialProblem }: { initialProblem: Problem }) {
  const [learning, setLearning] = useState<{ file: File; offer: LearnFormatOffer } | null>(null);
  const offered = useCallback((file: File, offer: LearnFormatOffer) => {
    setLearning({ file, offer });
  }, []);
  const back = useCallback(() => {
    setLearning(null);
  }, []);
  if (learning !== null) return <LearnFormat file={learning.file} offer={learning.offer} onCancel={back} />;
  return <StatementDropzone initialProblem={initialProblem} onLearnOffer={offered} />;
}
