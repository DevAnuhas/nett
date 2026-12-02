import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface SpecimenProps {
  label: string;
  children: ReactNode;
  className?: string;
}

/** One component state with its name underneath. */
export function Specimen({ label, children, className }: SpecimenProps) {
  return (
    <figure className={cn('flex min-w-0 flex-col gap-2', className)}>
      <div className="flex min-h-11 flex-wrap items-center gap-3">{children}</div>
      <figcaption className="text-xs text-subtle">{label}</figcaption>
    </figure>
  );
}
