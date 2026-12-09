import { EmptyState } from '@/components/nett/empty-state';
import { ErrorState } from '@/components/nett/error-state';
import { loadPlan, loadSpending } from '@/lib/data/plan';
import { getViewer } from '@/lib/data/viewer';
import { formatPeriod } from '@/lib/format/dates';
import { parseSpendingView } from '@/lib/spending/query';
import { ProjectTotals } from './project-totals';
import { SpendingControls } from './spending-controls';
import { SpendingRows } from './spending-rows';
import { SpendingTotal } from './spending-total';

type Params = Record<string, string | string[] | undefined>;

export async function SpendingContent({ searchParams }: { searchParams: Promise<Params> }) {
  const viewer = await getViewer();
  const view = parseSpendingView(await searchParams, viewer.today);
  const [report, plan] = await Promise.all([loadSpending(view.query), loadPlan()]);
  return (
    <div className="flex flex-col gap-6">
      <SpendingControls view={view} today={viewer.today} />
      {!report.ok && <ErrorState error={report.error} />}
      {report.ok && (
        <>
          <SpendingTotal
            label={view.by === 'project' ? 'Spent on projects' : 'Spent'}
            period={formatPeriod(report.data.from, report.data.to, viewer.today)}
            total={report.data.total}
          />
          {report.data.groups.length === 0 ? (
            <EmptyState title="Nothing spent in this period">
              Purchases appear here as your SMS alerts and statements arrive.
            </EmptyState>
          ) : (
            <SpendingRows report={report.data} />
          )}
          {view.by !== 'project' && plan.ok && plan.data.projects.length > 0 ? (
            <ProjectTotals projects={plan.data.projects} />
          ) : null}
        </>
      )}
    </div>
  );
}
