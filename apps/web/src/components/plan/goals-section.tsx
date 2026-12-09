import type { GoalView } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { Chip } from '@/components/nett/chip';
import { MoneyProse } from '@/components/nett/money-prose';
import { SectionHeader } from '@/components/nett/section-header';
import { Progress } from '@/components/ui/progress';
import { formatShortDate } from '@/lib/format/dates';
import { formatBps, formatMilli, progressFill } from '@/lib/plan/format';
import { GoalForm } from './forms/goal-form';
import { PlanSheet } from './plan-sheet';

function unitLine(goal: GoalView): string | null {
  if (goal.unitLabel === null || goal.quantityMilli === null || goal.unitPrice === null) return null;
  const quantity = formatMilli(goal.quantityMilli);
  return `${quantity} ${goal.unitLabel}${goal.depositBps === null ? '' : `, ${formatBps(goal.depositBps)} deposit`}`;
}

/** Goals with a target that can move (price per unit) and a projected date that says why. */
export function GoalsSection({ goals, today }: { goals: GoalView[]; today: string }) {
  return (
    <section id="goals" aria-labelledby="goals-title" className="scroll-mt-6">
      <SectionHeader id="goals-title" title="Goals">
        <PlanSheet trigger="Add goal" title="Add a goal">
          <GoalForm today={today} />
        </PlanSheet>
      </SectionHeader>
      {goals.length === 0 ? (
        <p className="text-muted-foreground">
          No goals yet. A goal shows when you will reach it at your real saving rate.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {goals.map((goal) => (
            <li key={goal.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
              {/* Stacked on phones: side by side, "x of y" squeezed the goal name onto two lines. */}
              <div className="flex flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
                <span className="font-medium">{goal.name}</span>
                <span className="text-sm text-muted-foreground">
                  <Amount value={goal.saved} size="sm" /> of <Amount value={goal.target} size="sm" />
                </span>
              </div>
              <Progress
                value={progressFill(goal.progressBps)}
                aria-label={`${goal.name} progress`}
                className="[&>[data-slot=progress-indicator]]:bg-mint"
              />
              {unitLine(goal) === null ? null : <p className="text-sm text-subtle">{unitLine(goal)}</p>}
              <p className="text-sm text-muted-foreground">
                <MoneyProse text={goal.explanation} />
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {goal.projectedDate === null ? (
                  <Chip kind="attention">Not on track at the current rate</Chip>
                ) : null}
                {goal.onTrack === true ? <Chip kind="verified">On track</Chip> : null}
                {goal.onTrack === false && goal.targetDate !== null ? (
                  <Chip kind="attention">Later than {formatShortDate(goal.targetDate, today)}</Chip>
                ) : null}
                <span className="ml-auto">
                  <PlanSheet trigger="Edit" label={`Edit ${goal.name}`} title="Edit goal" variant="ghost">
                    <GoalForm today={today} goal={goal} />
                  </PlanSheet>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
