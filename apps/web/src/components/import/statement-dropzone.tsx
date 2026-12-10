'use client';
import { FileUp } from 'lucide-react';
import { useActionState, useCallback, useState, useTransition } from 'react';
import { ConfirmSheet } from '@/components/nett/confirm/confirm-sheet';
import { importStatementAction } from '@/lib/actions/imports';
import { checkStatementFile } from '@/lib/import/statement-file';
import type { StatementFiles } from '@/lib/import/statement-file';
import { useFileDrop } from '@/lib/import/use-file-drop';
import { cn } from '@/lib/utils';
import { ImportProblem } from './import-problem';
import { ImportProgress } from './import-progress';
import { StatementFileButton } from './statement-file-button';

type Problem = { title: string; message: string } | null;

/** The server action that imports a statement; tests pass their own (components cannot mock modules). */
type ImportAction = typeof importStatementAction;

/** What an upload comes back with instead of a redirect: a step that keeps the file (D-131). */
type Step = Extract<Awaited<ReturnType<ImportAction>>, { ok: true }>['data'];

interface StatementDropzoneProps {
  initialProblem: Problem;
  /** Whether PDFs are taken: while learning is on, or with a saved PDF layout (the server says). */
  files: StatementFiles;
  importAction?: ImportAction;
  /** The upload came back with a step: choose the account, or learn the file's layout. */
  onStep?: (file: File, step: Step) => void;
}

/**
 * Drop a statement anywhere, or choose one. The file is checked here first, then the ConfirmSheet
 * names it and says the import cannot be taken back (UI run 6), then the server checks it again.
 */
export function StatementDropzone({
  initialProblem,
  files,
  importAction = importStatementAction,
  onStep,
}: StatementDropzoneProps) {
  const [file, setFile] = useState<File | null>(null);
  /** A checked file waiting for the person to confirm the import. */
  const [confirming, setConfirming] = useState(false);
  const [localProblem, setLocalProblem] = useState<Problem>(initialProblem);
  const upload = useCallback(
    async (_previous: Problem, formData: FormData): Promise<Problem> => {
      const result = await importAction(formData);
      // Success redirects to the result screen; a step or a problem comes back.
      const sent = formData.get('statement');
      if (result.ok && sent instanceof File) onStep?.(sent, result.data);
      return result.ok ? null : { title: result.error.title, message: result.error.message };
    },
    [importAction, onStep],
  );
  const [serverProblem, send, uploading] = useActionState(upload, null);
  const [, startTransition] = useTransition();

  const start = useCallback(
    (picked: File) => {
      const check = checkStatementFile(picked.name, picked.size, files);
      if (!check.ok) {
        setFile(null);
        setLocalProblem({ title: 'Not a statement export', message: check.message });
        return;
      }
      setLocalProblem(null);
      setFile(picked);
      setConfirming(true);
    },
    [files],
  );
  const handleConfirm = useCallback(async () => {
    if (file === null) return;
    const data = new FormData();
    data.set('statement', file);
    startTransition(() => {
      send(data);
    });
    await Promise.resolve();
  }, [file, send]);
  const dragging = useFileDrop(!uploading, start);

  const problem = localProblem ?? (uploading ? null : serverProblem);

  if (uploading && file !== null) return <ImportProgress file={file} />;

  return (
    <div className="flex flex-col gap-4">
      <div
        className={cn(
          'flex flex-col items-start gap-4 rounded-xl border-2 border-dashed p-6 transition-colors duration-[var(--nett-dur-fast)] md:p-8',
          dragging ? 'border-ring bg-mint-tint' : 'border-border-strong bg-card',
        )}
      >
        <FileUp aria-hidden="true" className="size-7 text-muted-foreground" strokeWidth={1.5} />
        <div className="flex flex-col gap-1">
          <p className="text-lg font-semibold">
            {dragging ? (
              'Drop it to import'
            ) : (
              <>
                {/* Touch screens cannot drag files in: say what they can do instead. */}
                <span className="pointer-coarse:hidden">Drop a statement here</span>
                <span className="hidden pointer-coarse:inline">Pick your statement file</span>
              </>
            )}
          </p>
          <p className="text-muted-foreground">
            {files.pdf
              ? 'A CSV, XLSX or PDF statement, up to 5 MB. One account per file.'
              : 'ComBank CSV or Sampath XLSX, up to 5 MB. One account per file.'}
          </p>
        </div>
        <StatementFileButton dragging={dragging} files={files} onFile={start} />
      </div>
      {problem === null ? null : <ImportProblem title={problem.title} message={problem.message} />}
      <ConfirmSheet
        open={confirming && file !== null}
        // The sheet closes after Import statement too: the file stays, so the progress can name it.
        onOpenChange={setConfirming}
        title="Import this statement?"
        consequence={`${file?.name ?? 'The file'}: Nett adds every transaction in it that it does not have yet, and checks the balance to the cent. An import cannot be taken back.`}
        confirmLabel="Import statement"
        onConfirm={handleConfirm}
      />
    </div>
  );
}
