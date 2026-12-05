'use client';

import * as React from 'react';
import { cn } from 'cn';
import { Progress as ProgressPrimitive } from 'radix-ui';

/* Nett: value null/undefined = indeterminate (a calm sweeping bar, not a spinner). */
function Progress({ className, value, ...props }: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  const determinate = typeof value === 'number';
  const offset = determinate ? 100 - Math.min(100, Math.max(0, value)) : 0;
  const indicatorStyle = React.useMemo(
    () => (determinate ? { transform: `translateX(-${offset}%)` } : undefined),
    [determinate, offset],
  );
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn(
        'relative flex h-1.5 w-full items-center overflow-x-hidden rounded-full bg-muted',
        className,
      )}
      value={value}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className={cn(
          'h-full rounded-full bg-primary',
          determinate
            ? 'w-full flex-1 transition-transform duration-[var(--nett-dur-slow)] ease-out'
            : 'w-2/5 animate-indeterminate',
        )}
        style={indicatorStyle}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
