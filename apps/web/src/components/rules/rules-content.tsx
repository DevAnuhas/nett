import { EmptyState } from '@/components/nett/empty-state';
import { ErrorState } from '@/components/nett/error-state';
import { SectionHeader } from '@/components/nett/section-header';
import { loadRules } from '@/lib/data/rules';
import { getViewer } from '@/lib/data/viewer';
import { ruleOrigin, ruleUndone, ruleUsage } from '@/lib/format/rule';
import { ruleSections } from '@/lib/rules/sections';
import { UndoResultArea } from './undo-result';
import { UndoRuleButton } from './undo-rule-button';

/** Active rules with their track record and Undo; undone rules apart, muted (the iPhone app's). */
export async function RulesContent() {
  const [loaded, viewer] = await Promise.all([loadRules(), getViewer()]);
  if (!loaded.ok) return <ErrorState error={loaded.error} />;
  if (loaded.data.length === 0) {
    return (
      <EmptyState title="No rules yet">
        When you answer a question, nett remembers the answer as a rule so the same question does not come
        back.
      </EmptyState>
    );
  }
  const { active, undone } = ruleSections(loaded.data);
  return (
    <UndoResultArea>
      {active.length === 0 ? null : (
        <section aria-labelledby="rules-active" className="flex flex-col">
          <SectionHeader id="rules-active" title="Active" />
          <ul className="flex flex-col divide-y rounded-lg border bg-card">
            {active.map((rule) => (
              <li
                key={rule.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="font-medium text-pretty">{rule.summary}</p>
                  <p className="text-sm text-muted-foreground">
                    {ruleUsage(rule, viewer.today, viewer.timeZone)}
                  </p>
                  <p className="text-sm text-subtle">{ruleOrigin(rule, viewer.today, viewer.timeZone)}</p>
                </div>
                <UndoRuleButton ruleId={rule.id} summary={rule.summary} hitCount={rule.hitCount} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {undone.length === 0 ? null : (
        <section aria-labelledby="rules-undone" className="flex flex-col">
          <SectionHeader id="rules-undone" title="Undone" />
          <ul className="flex flex-col divide-y rounded-lg border bg-card">
            {undone.map((rule) => (
              <li key={rule.id} className="flex flex-col gap-1 p-4 text-muted-foreground">
                <p className="text-pretty">{rule.summary}</p>
                <p className="text-sm">{ruleUndone(rule, viewer.today, viewer.timeZone)}</p>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-subtle">These no longer file anything.</p>
        </section>
      )}
    </UndoResultArea>
  );
}
