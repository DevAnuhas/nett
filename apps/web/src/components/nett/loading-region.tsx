import type { ReactNode } from 'react';

interface LoadingRegionProps {
  /** What is loading, for screen readers: 'Loading accounts'. */
  label: string;
  children: ReactNode;
  className?: string;
}

/** Skeletons are hidden from assistive tech; one polite message says what is loading. */
export function LoadingRegion({ label, children, className }: LoadingRegionProps) {
  return (
    <div aria-busy="true" className={className}>
      <output className="sr-only">{label}</output>
      <div aria-hidden="true" className="flex flex-col">
        {children}
      </div>
    </div>
  );
}
