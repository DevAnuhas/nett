import { formats } from '@nett/server';
import { ErrorState } from '@/components/nett/error-state';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { loadImport } from '@/lib/data/imports';
import { getViewer } from '@/lib/data/viewer';
import { FailedResult } from './failed-result';
import { HeldResult } from './held-result';
import { ImportNotFound } from './import-not-found';
import { ReconciledResult } from './reconciled-result';

interface ImportResultViewProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function ImportResultView({ params, searchParams }: ImportResultViewProps) {
  const [{ id }, query, viewer] = await Promise.all([params, searchParams, getViewer()]);
  const loaded = await loadImport(id);
  if (!loaded.ok) {
    return loaded.error.code === 'not_found' ? <ImportNotFound /> : <ErrorState error={loaded.error} />;
  }
  const result = loaded.data;
  return (
    <div className="flex flex-col gap-6">
      {query.duplicate === '1' ? (
        <Alert className="rounded-lg">
          <AlertDescription>
            You imported this exact file before. Nothing changed; this is that import.
          </AlertDescription>
        </Alert>
      ) : null}
      {result.status === 'reconciled' || result.status === 'duplicate_file' ? (
        <ReconciledResult result={result} today={viewer.today} />
      ) : null}
      {result.status === 'held' ? (
        <HeldResult result={result} today={viewer.today} learningOn={formats.formatLearningOn()} />
      ) : null}
      {result.status === 'failed' ? <FailedResult /> : null}
    </div>
  );
}
