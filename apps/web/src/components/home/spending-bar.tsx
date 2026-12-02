import { cn } from '@/lib/utils';

interface SpendingBarProps {
  /** 0-100 of the cap. */
  fill: number;
  over: boolean;
}

/** Only capped categories get a bar: mint while within the cap, ochre once over. Decorative. */
export function SpendingBar({ fill, over }: SpendingBarProps) {
  return (
    <svg
      aria-hidden="true"
      className="h-1.5 w-full overflow-hidden rounded-full"
      preserveAspectRatio="none"
      viewBox="0 0 100 1"
    >
      <rect width="100" height="1" className="fill-muted" />
      <rect width={fill} height="1" className={cn(over ? 'fill-attention' : 'fill-mint')} />
    </svg>
  );
}
