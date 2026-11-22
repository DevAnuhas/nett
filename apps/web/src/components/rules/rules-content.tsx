import { EmptyState } from '@/components/nett/empty-state';
import { ErrorState } from '@/components/nett/error-state';
import { loadRules } from '@/lib/data/rules';
import { getViewer } from '@/lib/data/viewer';
import { ruleOrigin, ruleUsage } from '@/lib/format/rule';
import { UndoRuleButton } from './undo-rule-button';

export async function RulesContent() {
  const [loaded, viewer] = await Promise.all([loadRules(), getViewer()]);
  if (!loaded.ok) return <ErrorState error={loaded.error} />;
  const active = loaded.data.filter((r) => r.active);
  if (active.length === 0) {
    return (
      <EmptyState title="No rules yet">
        When you answer a question, nett remembers the answer as a rule so the same question does not come
        back.
      </EmptyState>
    );
  }
  return (
    <ul className="flex flex-col divide-y rounded-lg border bg-card">
      {active.map((rule) => (
        <li key={rule.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="font-medium text-pretty">{rule.summary}</p>
            <p className="text-sm text-muted-foreground">{ruleUsage(rule, viewer.today)}</p>
            <p className="text-sm text-subtle">{ruleOrigin(rule, viewer.today)}</p>
          </div>
          <UndoRuleButton ruleId={rule.id} summary={rule.summary} hitCount={rule.hitCount} />
        </li>
      ))}
    </ul>
  );
}
