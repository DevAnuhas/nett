import type { PlanView } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { NameAmountRow } from '@/components/nett/name-amount-row';
import { SectionHeader } from '@/components/nett/section-header';
import { projectStatusSuffix } from '@/lib/plan/edit';
import { ProjectForm } from './forms/project-form';
import { PlanSheet } from './plan-sheet';

/** Projects keep their spending out of personal spending and Safe to spend. */
export function ProjectsSection({ projects }: { projects: PlanView['projects'] }) {
  return (
    <section id="projects" aria-labelledby="projects-title" className="scroll-mt-6">
      <SectionHeader id="projects-title" title="Projects">
        <PlanSheet
          trigger="Add project"
          title="Add a project"
          description="Its spending is tracked apart from your daily money."
        >
          <ProjectForm />
        </PlanSheet>
      </SectionHeader>
      {projects.length === 0 ? (
        <p className="text-muted-foreground">
          No projects. Use one for a renovation or a wedding so it does not eat into Safe to spend.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border bg-card">
          {projects.map((p) => (
            <li key={p.id} className="flex flex-col gap-1 p-4">
              <NameAmountRow>
                <span className="font-medium">{p.name}</span>
                <Amount value={p.spent} />
              </NameAmountRow>
              <span className="flex items-center justify-between gap-3">
                <span className="text-sm text-subtle">
                  {p.budget === null ? 'No budget' : 'Budget '}
                  {p.budget === null ? null : <Amount value={p.budget} size="sm" className="font-normal" />}
                  {projectStatusSuffix(p.status)}
                </span>
                <PlanSheet trigger="Edit" label={`Edit ${p.name}`} title="Edit project" variant="ghost">
                  <ProjectForm project={p} />
                </PlanSheet>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
