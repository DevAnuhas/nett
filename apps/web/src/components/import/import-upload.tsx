import { statementFiles } from '@/lib/import/submit';
import { uiError } from '@/lib/ui-error';
import type { UiErrorCode } from '@/lib/ui-error';
import { StatementImport } from './statement-import';

interface ImportUploadProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const KNOWN: ReadonlySet<UiErrorCode> = new Set([
  'unsupported',
  'invalid_input',
  'rate_limited',
  'unexpected',
  'permission_denied',
]);

function problemFor(error: string | string[] | undefined): { title: string; message: string } | null {
  if (error === 'no_file') {
    return { title: 'No file arrived', message: 'Share the statement file itself, not a link to it.' };
  }
  const code = typeof error === 'string' ? [...KNOWN].find((k) => k === error) : undefined;
  if (code === undefined) return null;
  const { title, message } = uiError(code);
  return { title, message };
}

/** The upload (dropzone, or the offer to learn a layout), plus any problem a share-sheet import reported back through ?error=. */
export async function ImportUpload({ searchParams }: ImportUploadProps) {
  const [{ error }, files] = await Promise.all([searchParams, statementFiles()]);
  const problem = problemFor(error);
  return <StatementImport initialProblem={problem} files={files} />;
}
