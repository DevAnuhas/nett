import type { ReactNode } from 'react';

interface DesignSectionProps {
  id: string;
  title: string;
  note?: string;
  children: ReactNode;
}

export function DesignSection({ id, title, note, children }: DesignSectionProps) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-5 border-t pt-8">
      <div className="flex max-w-prose flex-col gap-1">
        <h2 id={id} className="text-xl font-semibold tracking-tight">
          {title}
        </h2>
        {note === undefined ? null : <p className="text-muted-foreground">{note}</p>}
      </div>
      {children}
    </section>
  );
}
