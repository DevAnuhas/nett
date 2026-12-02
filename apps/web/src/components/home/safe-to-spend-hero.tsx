import { Amount } from '@/components/nett/amount';
import { ErrorState } from '@/components/nett/error-state';
import { loadSafeToSpend } from '@/lib/data/home';

/** The one big number: what can be spent today without touching savings or bills. */
export async function SafeToSpendHero() {
  const result = await loadSafeToSpend();
  return (
    <section aria-labelledby="safe-to-spend" className="flex flex-col gap-2 pt-2 pb-2 lg:pt-0">
      <h1 id="safe-to-spend" className="text-base font-medium text-muted-foreground">
        Safe to spend today
      </h1>
      {result.ok ? (
        <>
          <Amount size="hero" value={result.data.today} className="-ml-0.5" />
          {result.data.overBy === null ? null : (
            <p className="font-medium text-attention">
              <Amount value={result.data.overBy} tone="attention" /> over today’s share
            </p>
          )}
          <p className="max-w-[46ch] text-muted-foreground">{result.data.explanation}</p>
        </>
      ) : (
        <ErrorState error={result.error} compact className="mt-2" />
      )}
    </section>
  );
}
