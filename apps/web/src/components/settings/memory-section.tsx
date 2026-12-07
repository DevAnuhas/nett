import type { MemoryFact } from '@nett/server/contracts-ai.ts';
import { SectionHeader } from '@/components/nett/section-header';
import { MemoryRow } from './memory-row';

export function MemorySection({ facts }: { facts: readonly MemoryFact[] }) {
  return (
    <section id="memory" aria-labelledby="memory-title" className="flex scroll-mt-6 flex-col gap-3">
      <SectionHeader id="memory-title" title="What Nett remembers" />
      {facts.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Facts you ask Nett to remember about a payment appear here.
        </p>
      ) : (
        facts.map((fact) => <MemoryRow key={fact.id} fact={fact} />)
      )}
    </section>
  );
}
