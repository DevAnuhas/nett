import Link from 'next/link';
import type { ReactNode } from 'react';
import type { AccountSummary, SafeToSpend } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { ErrorState } from '@/components/nett/error-state';
import { Button } from '@/components/ui/button';
import { hiddenByHomeNotice, loadBalances, loadSafeToSpend } from '@/lib/data/home';
import type { Loaded } from '@/lib/data/load';
import { hasSafeToSpendBasis } from '@/lib/home/basis';

/** No figure: a quiet dash where the number goes, so the layout keeps its shape. */
const NO_FIGURE = (
  <p aria-hidden="true" className="text-hero font-semibold text-subtle">
    —
  </p>
);

const NO_BASIS = (
  <>
    {NO_FIGURE}
    <p className="max-w-[46ch] text-muted-foreground">
      Add an account and your first statement, and nett works out what’s safe to spend.
    </p>
    {/* Outline: the setup card below carries the one filled call to action. */}
    <Button asChild variant="outline" className="mt-2 self-start">
      <Link href="/onboarding?step=accounts">Add an account</Link>
    </Button>
  </>
);

function figure(safe: SafeToSpend): ReactNode {
  return (
    <>
      <Amount size="hero" value={safe.today} className="-ml-0.5" />
      {safe.overBy === null ? null : (
        <p className="font-medium text-attention">
          <Amount value={safe.overBy} tone="attention" /> over today’s share
        </p>
      )}
      <p className="max-w-[46ch] text-muted-foreground">{safe.explanation}</p>
    </>
  );
}

function body(result: Loaded<SafeToSpend>, balances: Loaded<AccountSummary[]>, hidden: boolean): ReactNode {
  if (!result.ok) return hidden ? NO_FIGURE : <ErrorState error={result.error} compact className="mt-2" />;
  // Without a cycle or one known balance, "Rs 0.00 safe to spend" would only say "nothing set up yet"
  // in the loudest way possible (UX review S8). When balances failed to load, show the number.
  if (balances.ok && !hasSafeToSpendBasis({ hasCycle: result.data.cycle !== null }, balances.data)) {
    return NO_BASIS;
  }
  return figure(result.data);
}

/** The one big number: what can be spent today without touching savings or bills. */
export async function SafeToSpendHero() {
  const [result, balances] = await Promise.all([loadSafeToSpend(), loadBalances()]);
  const hidden = await hiddenByHomeNotice(result);
  return (
    <section aria-labelledby="safe-to-spend" className="flex flex-col gap-2 pt-2 pb-2 lg:pt-0">
      <h1 id="safe-to-spend" className="text-base font-medium text-muted-foreground">
        Safe to spend today
      </h1>
      {body(result, balances, hidden)}
    </section>
  );
}
