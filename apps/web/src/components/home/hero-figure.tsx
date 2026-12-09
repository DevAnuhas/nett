import { Amount } from '@/components/nett/amount';
import { heroAmountSize } from '@/lib/home/subline';
import type { SafeToSpendCard } from '@/lib/home/subline';
import { HeroFacts } from './hero-facts';

/** The number, what went over today, and two short facts with the one-line explanation on request. */
export function HeroFigure({ card }: { card: Extract<SafeToSpendCard, { kind: 'figure' }> }) {
  return (
    <>
      {/* Whole rupees: the server cuts the figure down (D-129), so the ".00" says nothing. */}
      <Amount size={heroAmountSize(card.today)} whole value={card.today} className="-ml-0.5" />
      {card.overBy === null ? null : (
        <p className="font-medium text-attention">
          <Amount value={card.overBy} tone="attention" /> over today’s share
        </p>
      )}
      <HeroFacts facts={card.subline.facts} detail={card.subline.detail} />
    </>
  );
}
