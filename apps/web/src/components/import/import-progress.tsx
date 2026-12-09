import { FileText } from 'lucide-react';
import { Progress } from '@/components/ui/progress';
import { formatBytes } from '@/lib/format/bytes';

const STAGES = {
  import: {
    label: 'Importing the statement',
    text: 'Checking that every row adds up, then matching it against your SMS estimates.',
  },
  learn: {
    label: 'Learning this format',
    text: 'Learning this format… Then Nett checks every row of the file before anything is imported.',
  },
} as const;

/** While the server works. Nett cannot know how long a statement takes, so the bar says so. */
export function ImportProgress({ file, stage = 'import' }: { file: File; stage?: keyof typeof STAGES }) {
  const { label, text } = STAGES[stage];
  return (
    <div aria-busy="true" className="flex flex-col gap-4 rounded-xl border bg-card p-6 md:p-8">
      <div className="flex items-center gap-3">
        <FileText aria-hidden="true" className="size-6 text-muted-foreground" strokeWidth={1.5} />
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-medium">{file.name}</span>
          <span className="text-sm text-subtle">{formatBytes(file.size)}</span>
        </div>
      </div>
      <Progress aria-label={label} />
      <output className="text-muted-foreground">{text}</output>
    </div>
  );
}
