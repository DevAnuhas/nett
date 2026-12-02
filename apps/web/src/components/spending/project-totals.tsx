import Link from 'next/link';
import type { PlanView } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { SectionHeader } from '@/components/nett/section-header';

/** Project spending is kept out of personal spending and Safe to spend; it is shown here on its own. */
export function ProjectTotals({ projects }: { projects: PlanView['projects'] }) {
  return (
    <section aria-labelledby="projects-apart">
      <SectionHeader id="projects-apart" title="Projects, kept separate">
        <Link
          href="/spending?by=project"
          className="-my-3 inline-flex min-h-11 items-center text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          By project
        </Link>
      </SectionHeader>
      <p className="mb-3 text-sm text-muted-foreground">
        Not counted in the totals above or in Safe to spend.
      </p>
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {projects.map((p) => (
          <li key={p.id} className="flex items-baseline justify-between gap-3 px-4 py-3">
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-medium">{p.name}</span>
              {p.budget === null ? null : (
                <span className="text-sm text-subtle">
                  Budget <Amount value={p.budget} size="sm" className="font-normal" />
                </span>
              )}
            </span>
            <Amount value={p.spent} />
          </li>
        ))}
      </ul>
    </section>
  );
}
