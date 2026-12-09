import type { Money } from '@nett/core/types.ts';
import { amountParts, amountTone } from '@/lib/format/amount';
import type { AmountToneOption, SignMode } from '@/lib/format/amount';
import { cn } from '@/lib/utils';

/** The hero in three steps (full, then smaller for long figures), and the plain sizes. */
export type AmountSize = 'hero' | 'hero-md' | 'hero-sm' | '3xl' | 'xl' | 'lg' | 'base' | 'sm';

interface AmountProps {
  value: Money;
  /** 'auto': minus only when negative. 'always': + for money in (lists of movements). */
  sign?: SignMode;
  tone?: AmountToneOption;
  /** Pencil style: not yet confirmed by a statement. */
  estimated?: boolean;
  /** Never happened: struck through, excluded from balances. */
  voided?: boolean;
  size?: AmountSize;
  /** Whole units: leave out a fraction that is all zeros (".00"). Real cents always show. */
  whole?: boolean;
  className?: string;
}

const SIZE_CLASS: Record<AmountSize, string> = {
  hero: 'text-hero font-semibold',
  'hero-md': 'text-[2.5rem] leading-none tracking-[-0.03em] font-semibold',
  'hero-sm': 'text-[2rem] leading-none tracking-[-0.025em] font-semibold',
  '3xl': 'text-3xl font-semibold',
  xl: 'text-xl font-semibold',
  lg: 'text-lg font-medium',
  base: 'text-base font-medium',
  sm: 'text-sm font-medium',
};

const TONE_CLASS = { neutral: '', positive: 'text-positive', attention: 'text-attention' } as const;

/**
 * Every amount in Nett renders through this component: canonical formatMoney text, tabular
 * numerals, a true minus sign, and pencil styling for estimates. The hero size de-emphasises
 * the currency and the cents so the whole rupees read first, without hiding exactness.
 */
export function Amount({
  value,
  sign = 'auto',
  tone = 'auto',
  estimated = false,
  voided = false,
  size = 'base',
  whole = false,
  className,
}: AmountProps) {
  const exact = amountParts(value, sign);
  const parts = whole && /^\.0+$/u.test(exact.fraction) ? { ...exact, fraction: '' } : exact;
  const resolvedTone = amountTone(value, sign, tone);
  const classes = cn(
    'nett-amount',
    SIZE_CLASS[size],
    !estimated && !voided && TONE_CLASS[resolvedTone],
    className,
  );
  let status = '';
  if (voided) status = ', void';
  else if (estimated) status = ', estimated';
  if (size === 'hero' || size === 'hero-md' || size === 'hero-sm') {
    return (
      <span className={classes} data-estimated={estimated} data-void={voided} data-size={size}>
        <span>{parts.sign}</span>
        <span className="mr-[0.08em] align-[0.42em] text-[0.42em] font-medium tracking-normal text-muted-foreground">
          {parts.symbol.trim()}
        </span>
        <span>{parts.integer}</span>
        <span className="text-[0.56em] font-medium tracking-[-0.01em] text-muted-foreground">
          {parts.fraction}
        </span>
        {status === '' ? null : <span className="sr-only">{status}</span>}
      </span>
    );
  }
  return (
    <span className={classes} data-estimated={estimated} data-void={voided}>
      {parts.sign}
      {parts.symbol}
      {parts.integer}
      {parts.fraction}
      {status === '' ? null : <span className="sr-only">{status}</span>}
    </span>
  );
}
