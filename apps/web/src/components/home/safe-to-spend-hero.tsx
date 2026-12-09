import Link from 'next/link';
import type { AccountSummary, SafeToSpend } from '@nett/server/contracts.ts';
import { ErrorState } from '@/components/nett/error-state';
import { Button } from '@/components/ui/button';
import { hiddenByHomeNotice, loadBalances, loadSafeToSpend } from '@/lib/data/home';
import type { Loaded } from '@/lib/data/load';
import { getViewer } from '@/lib/data/viewer';
import { hasAddedAccounts, safeToSpendCard } from '@/lib/home/subline';
import { HeroFigure } from './hero-figure';
import { SAFE_TO_SPEND_HEADING_ID, SafeToSpendHeading } from './safe-to-spend-heading';

/** Failed, with a Home notice that already says so: a quiet dash where the number goes. */
const NO_FIGURE = (
  <p aria-hidden="true" className="text-hero font-semibold text-subtle">
    —
  </p>
);

function body(
  result: Loaded<SafeToSpend>,
  balances: Loaded<AccountSummary[]>,
  hidden: boolean,
  today: string,
) {
  if (!result.ok) return hidden ? NO_FIGURE : <ErrorState error={result.error} compact className="mt-2" />;
  const card = safeToSpendCard(result.data, today);
  if (card.kind === 'figure') return <HeroFigure card={card} />;
  // When balances failed to load, never ask for an account the person may well have.
  const offerAddAccount = balances.ok && !hasAddedAccounts(balances.data);
  // Before the first payday there is no number and no placeholder for one: only why (D-129).
  return (
    <>
      <p className="max-w-[46ch] text-lg text-muted-foreground">{card.line}</p>
      {offerAddAccount ? (
        // Outline: the setup card below carries the one filled call to action.
        <Button asChild variant="outline" className="mt-2 self-start">
          <Link href="/onboarding?step=accounts">Add an account</Link>
        </Button>
      ) : null}
    </>
  );
}

/** The one big number: what can be spent today without touching savings or bills. */
export async function SafeToSpendHero() {
  const [result, balances, viewer] = await Promise.all([loadSafeToSpend(), loadBalances(), getViewer()]);
  const hidden = await hiddenByHomeNotice(result);
  return (
    <section aria-labelledby={SAFE_TO_SPEND_HEADING_ID} className="flex flex-col gap-2 pt-2 pb-2 lg:pt-0">
      <SafeToSpendHeading />
      {body(result, balances, hidden, viewer.today)}
    </section>
  );
}
