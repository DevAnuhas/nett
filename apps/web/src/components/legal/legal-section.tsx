import type { ReactNode } from 'react';

interface LegalSectionProps {
  /** The anchor other pages link to (/privacy#deletion). */
  id: string;
  title: string;
  children: ReactNode;
}

/** One section of a legal page: a heading people can link to, then plain paragraphs and lists. */
export function LegalSection({ id, title, children }: LegalSectionProps) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-6 flex-col gap-3">
      <h2 id={`${id}-title`} className="text-lg font-semibold text-foreground">
        {title}
      </h2>
      <div className="flex flex-col gap-3 leading-relaxed text-foreground [&_li]:pl-1 [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1.5 [&_ul]:pl-5">
        {children}
      </div>
    </section>
  );
}
