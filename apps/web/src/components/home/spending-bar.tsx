import { cn } from '@/lib/utils';

interface SpendingBarProps {
  /** 0-100 */
  fill: number;
  tone: 'neutral' | 'within-cap' | 'over-cap';
}

/** Ink for a capped category, ochre once over; green stays reserved for verified money. */
const FILL = {
  neutral: 'text-border-strong',
  'within-cap': 'text-foreground',
  'over-cap': 'text-attention',
} as const;

/** A hairline bar. Decorative: the row states the numbers in words. */
export function SpendingBar({ fill, tone }: SpendingBarProps) {
  return (
    <svg
      aria-hidden="true"
      className="h-1 w-full overflow-hidden rounded-full"
      preserveAspectRatio="none"
      viewBox="0 0 100 1"
    >
      <rect width="100" height="1" className="fill-muted" />
      <rect width={fill} height="1" fill="currentColor" className={cn(FILL[tone])} />
    </svg>
  );
}
