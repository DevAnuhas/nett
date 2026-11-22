import { Amount } from '@/components/nett/amount';
import { DesignSection } from './design-section';

const HERO = { minor: 144_084, currency: 'LKR' };

const STEPS = [
  { name: '3xl, 30 px', className: 'text-3xl font-semibold', sample: 'Reconciled to the cent' },
  { name: 'xl, 22 px', className: 'text-xl font-semibold', sample: 'Questions' },
  { name: 'lg, 17 px', className: 'text-lg font-semibold', sample: 'This cycle' },
  { name: 'base, 15 px', className: 'text-base', sample: 'Rs 15,000.00 to K PERERA on 28 Nov. What was it?' },
  { name: 'sm, 13 px', className: 'text-sm text-muted-foreground', sample: 'ComBank Everyday, from an SMS' },
  { name: 'xs, 12 px', className: 'text-xs font-medium text-muted-foreground', sample: 'Verified to 30 Nov' },
] as const;

export function TypeSection() {
  return (
    <DesignSection
      id="type"
      title="Type"
      note="Inter with its optical-size axis, so the hero gets the display cut and small text the sturdier text cut. Every amount uses tabular numerals."
    >
      <div className="flex flex-col gap-1">
        <Amount size="hero" value={HERO} />
        <span className="text-xs text-subtle">hero, 52 px, tabular; currency and cents step back</span>
      </div>
      <dl className="flex flex-col gap-4">
        {STEPS.map((step) => (
          <div key={step.name} className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-6">
            <dt className="w-32 shrink-0 text-xs text-subtle">{step.name}</dt>
            <dd className={step.className}>{step.sample}</dd>
          </div>
        ))}
      </dl>
    </DesignSection>
  );
}
