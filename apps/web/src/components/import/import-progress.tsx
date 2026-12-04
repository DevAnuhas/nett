import { FileText } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { formatBytes } from '@/lib/format/bytes';

/** While the server works. Nett cannot know how long a statement takes, so the bar says so. */
export function ImportProgress({ file }: { file: File }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8">
      <div className="flex items-center gap-3">
        <FileText aria-hidden="true" className="size-6 text-muted-foreground" strokeWidth={1.5} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{file.name}</span>
          <span className="text-sm text-subtle">{formatBytes(file.size)}</span>
        </div>
      </div>
      <Progress aria-label="Importing the statement" />
      <output className="text-muted-foreground">
        Checking that every row adds up, then matching it against your SMS estimates.
      </output>
    </div>
  );
}
