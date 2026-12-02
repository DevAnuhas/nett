import type { ReactNode } from 'react';

interface GuideStepProps {
  n: number;
  id: string;
  title: string;
  children: ReactNode;
}

/** One numbered step of a setup guide. Lives in an <ol>; the visible number is decoration. */
export function GuideStep({ n, id, title, children }: GuideStepProps) {
  return (
    <li aria-labelledby={id} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 gap-y-3">
      <span
        aria-hidden="true"
        className="nett-amount flex size-8 items-center justify-center rounded-full border border-border-strong text-sm font-semibold text-muted-foreground"
      >
        {n}
      </span>
      <h2 id={id} className="self-center text-lg font-semibold">
        {title}
      </h2>
      <div className="col-start-2 flex min-w-0 flex-col gap-3 text-pretty">{children}</div>
    </li>
  );
}
