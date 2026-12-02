import { ImportUpload } from '@/components/import/import-upload';

interface ImportStepProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Step 3: the first statement, which turns SMS estimates into verified balances. */
export function ImportStep({ searchParams }: ImportStepProps) {
  return (
    <div className="flex flex-col gap-3">
      <ImportUpload searchParams={searchParams} />
      <p className="text-sm text-muted-foreground">
        No statement to hand? Skip this step: SMS estimates work on their own until the first one arrives.
      </p>
    </div>
  );
}
