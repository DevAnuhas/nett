import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { Slot } from 'radix-ui';
// Nett: a wrapping label keeps its amounts whole (the owner's rule; see `wrap` below).
import { MoneyProse } from '@/components/nett/money-prose';

/*
 * Nett: every size keeps a >= 44 px touch target. `sm` and `icon-sm` are drawn smaller but
 * extend their hit area with an invisible ::before. Focus uses the shared solid ring.
 */
const HIT_AREA = "before:absolute before:-inset-1 before:content-['']";

const buttonVariants = cva(
  "group/button relative inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding font-medium whitespace-nowrap transition-[background-color,border-color,color,transform,opacity] duration-[var(--nett-dur-fast)] ease-out outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:not-aria-[haspopup]:scale-[0.98] disabled:pointer-events-none disabled:not-aria-busy:text-subtle aria-busy:animate-pulse-soft aria-busy:cursor-progress aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[18px]",
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground hover:bg-primary/88 disabled:not-aria-busy:border-border disabled:not-aria-busy:bg-muted',
        outline:
          'border-border-strong bg-card text-foreground hover:border-input hover:bg-muted aria-expanded:bg-muted disabled:not-aria-busy:border-border disabled:not-aria-busy:bg-muted',
        secondary:
          'bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_6%)] aria-expanded:bg-secondary disabled:not-aria-busy:border-border disabled:not-aria-busy:bg-muted',
        ghost: 'text-foreground hover:bg-muted aria-expanded:bg-muted',
        destructive:
          'border-destructive/35 bg-attention-tint text-destructive hover:border-destructive focus-visible:ring-destructive disabled:not-aria-busy:border-border disabled:not-aria-busy:bg-muted',
        link: 'text-foreground underline decoration-border-strong underline-offset-4 hover:decoration-foreground',
      },
      size: {
        default: 'h-11 gap-2 px-4 text-base has-data-[icon=inline-start]:pl-3.5',
        sm: cn('h-9 gap-1.5 px-3 text-sm', HIT_AREA),
        lg: 'h-13 gap-2 px-5 text-lg',
        icon: "size-11 rounded-full [&_svg:not([class*='size-'])]:size-5",
        'icon-sm': cn('size-9 rounded-full', HIT_AREA),
      },
      /*
       * Nett: a label that carries a name or an amount ("Record Rs 2,000.00 from Ama", "Revoke
       * <device>") wraps inside the button instead of running out of it on a narrow phone. The
       * button keeps its size's height as a minimum and may shrink to its container.
       */
      wrap: {
        true: 'h-auto max-w-full min-w-0 shrink py-2 text-balance whitespace-normal',
        false: '',
      },
    },
    compoundVariants: [
      { wrap: true, size: 'default', className: 'min-h-11' },
      { wrap: true, size: 'sm', className: 'min-h-9 py-1.5' },
      { wrap: true, size: 'lg', className: 'min-h-13 py-2.5' },
    ],
    defaultVariants: {
      variant: 'default',
      size: 'default',
      wrap: false,
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  wrap = false,
  asChild = false,
  children,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot.Root : 'button';

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, wrap, className }))}
      {...props}
    >
      {/* A wrapping plain-text label is one run of text (a flex button would lay its pieces side by
          side), breaks at any space but the one after "Rs", and breaks a word longer than the button. */}
      {wrap === true && !asChild && typeof children === 'string' ? (
        <span className="min-w-0 break-words">
          <MoneyProse text={children} />
        </span>
      ) : (
        children
      )}
    </Comp>
  );
}

export { Button, buttonVariants };
