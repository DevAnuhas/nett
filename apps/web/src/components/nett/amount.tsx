import type { Money } from '@nett/core/types.ts';
import { amountParts, amountTone } from '@/lib/format/amount';
import type { AmountToneOption, SignMode } from '@/lib/format/amount';
import { cn } from '@/lib/utils';

export type AmountSize = 'hero' | 'display' | 'title' | 'heading' | 'body' | 'small';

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
  className?: string;
}

const SIZE_CLASS: Record<AmountSize, string> = {
  hero: 'text-hero font-semibold',
  display: 'text-3xl font-semibold',
  title: 'text-xl font-semibold',
  heading: 'text-lg font-medium',
  body: 'text-base font-medium',
  small: 'text-sm font-medium',
};

const TONE_CLASS = { neutral: '', positive: 'text-positive', attention: 'text-attention' } as const;

/**
 * Every amount in nett renders through this component: canonical formatMoney text, tabular
 * numerals, a true minus sign, and pencil styling for estimates. The hero size de-emphasises
 * the currency and the cents so the whole rupees read first, without hiding exactness.
 */
export function Amount({
  value,
  sign = 'auto',
  tone = 'auto',
  estimated = false,
  voided = false,
  size = 'body',
  className,
}: AmountProps) {
  const parts = amountParts(value, sign);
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
  if (size === 'hero' || size === 'display') {
    return (
      <span className={classes} data-estimated={estimated} data-void={voided}>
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
