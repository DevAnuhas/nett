import type { SafeToSpend } from '@nett/server/contracts.ts';
import { Amount } from '@/components/nett/amount';
import { heroSubline } from '@/lib/home/subline';
import { HeroFacts } from './hero-facts';

/** The number, what went over today, and two short facts with their qualifier on request. */
export function HeroFigure({ safe, today }: { safe: SafeToSpend; today: string }) {
  const subline = heroSubline(safe, today);
  return (
    <>
      <Amount size="hero" value={safe.today} className="-ml-0.5" />
      {safe.overBy === null ? null : (
        <p className="font-medium text-attention">
          <Amount value={safe.overBy} tone="attention" /> over today’s share
        </p>
      )}
      <HeroFacts facts={subline.facts} detail={subline.detail} />
    </>
  );
}
