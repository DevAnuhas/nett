import type { ReactNode } from 'react';
import { ErrorState } from '@/components/nett/error-state';
import { SectionHeader } from '@/components/nett/section-header';
import type { Loaded } from '@/lib/data/load';

interface SectionMeta {
  id: string;
  title: string;
}

/** A section whose data could not load says so in place; the rest of the page still works. */
function SectionFailed({ id, title, loaded }: SectionMeta & { loaded: Loaded<unknown> }) {
  if (loaded.ok) return null;
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id={`${id}-title`} title={title} />
      <ErrorState error={loaded.error} compact />
    </section>
  );
}

export function orFailed<T>(loaded: Loaded<T>, meta: SectionMeta, render: (data: T) => ReactNode): ReactNode {
  return loaded.ok ? render(loaded.data) : <SectionFailed id={meta.id} title={meta.title} loaded={loaded} />;
}
