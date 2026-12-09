'use client';
import { useCallback, useRef } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { statementAccept } from '@/lib/import/statement-file';
import type { StatementFiles } from '@/lib/import/statement-file';
import { useHydrated } from '@/lib/use-hydrated';

interface StatementFileButtonProps {
  /** A file is being dragged over the page: the button steps back to outline. */
  dragging: boolean;
  /** Whether the picker offers PDFs (the server says, per person). */
  files: StatementFiles;
  onFile: (file: File) => void;
}

/**
 * "Choose a file": a Nett button over a hidden file input (no browser-drawn file widget, D-054).
 * The input keeps its label "Statement file" for the import journeys.
 */
export function StatementFileButton({ dragging, files, onFile }: StatementFileButtonProps) {
  const hydrated = useHydrated();
  const input = useRef<HTMLInputElement>(null);
  const handleChoose = useCallback(() => {
    input.current?.click();
  }, []);
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const picked = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (picked !== undefined) onFile(picked);
    },
    [onFile],
  );
  return (
    <>
      <Button
        onClick={handleChoose}
        variant={dragging ? 'outline' : 'default'}
        disabled={!hydrated}
        aria-busy={!hydrated}
      >
        Choose a file
      </Button>
      <input
        ref={input}
        type="file"
        name="statement"
        accept={statementAccept(files)}
        onChange={handleChange}
        disabled={!hydrated}
        aria-label="Statement file"
        className="sr-only"
        tabIndex={-1}
      />
    </>
  );
}
