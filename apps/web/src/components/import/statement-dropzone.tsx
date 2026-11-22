'use client';
import { FileUp } from 'lucide-react';
import { useActionState, useCallback, useRef, useState, useTransition } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { importStatementAction } from '@/lib/actions/imports';
import { checkStatementFile, STATEMENT_ACCEPT } from '@/lib/import/statement-file';
import { useFileDrop } from '@/lib/import/use-file-drop';
import { cn } from '@/lib/utils';
import { ImportProblem } from './import-problem';
import { ImportProgress } from './import-progress';
import { useHydrated } from '@/lib/use-hydrated';

type Problem = { title: string; message: string } | null;

async function upload(_previous: Problem, formData: FormData): Promise<Problem> {
  const result = await importStatementAction(formData);
  // Success redirects to the result screen; only problems come back here.
  return result.ok ? null : { title: result.error.title, message: result.error.message };
}

/** Drop a statement anywhere, or choose one. The file is checked here first, then on the server. */
export function StatementDropzone({ initialProblem }: { initialProblem: Problem }) {
  const hydrated = useHydrated();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [localProblem, setLocalProblem] = useState<Problem>(initialProblem);
  const [serverProblem, send, uploading] = useActionState(upload, null);
  const [, startTransition] = useTransition();

  const start = useCallback(
    (picked: File) => {
      const check = checkStatementFile(picked.name, picked.size);
      if (!check.ok) {
        setFile(null);
        setLocalProblem({ title: 'Not a statement export', message: check.message });
        return;
      }
      setLocalProblem(null);
      setFile(picked);
      const data = new FormData();
      data.set('statement', picked);
      startTransition(() => {
        send(data);
      });
    },
    [send],
  );

  const dragging = useFileDrop(!uploading, start);
  const handleChoose = useCallback(() => {
    input.current?.click();
  }, []);
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const picked = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (picked !== undefined) start(picked);
    },
    [start],
  );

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
            ComBank CSV or Sampath XLSX, up to 5 MB. One account per file.
          </p>
        </div>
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
          accept={STATEMENT_ACCEPT}
          onChange={handleChange}
          disabled={!hydrated}
          aria-label="Statement file"
          className="sr-only"
          tabIndex={-1}
        />
      </div>
      {problem === null ? null : <ImportProblem title={problem.title} message={problem.message} />}
    </div>
  );
}
