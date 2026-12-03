import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface OptionContentProps {
  label: string;
  description?: string;
  selected: boolean;
}

/** A plain choice row: its label (and a quieter line under it), and a check when chosen. */
export function OptionContent({ label, description, selected }: OptionContentProps) {
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn('break-words', selected && 'font-medium')}>{label}</span>
        {description === undefined ? null : <span className="text-sm text-subtle">{description}</span>}
      </span>
      <Check
        aria-hidden="true"
        className={cn('size-5 shrink-0 text-positive', selected ? 'visible' : 'invisible')}
      />
    </>
  );
}
