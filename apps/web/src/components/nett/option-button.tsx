'use client';
import { useId } from 'react';
import type { MouseEventHandler } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';
import { useHydrated } from '@/lib/use-hydrated';
import { MoneyProse } from './money-prose';

interface OptionButtonProps {
  label: string;
  hint?: string;
  /** Chosen with the keys: filled. The best guess is not filled until pressed or chosen. */
  selected?: boolean;
  bestGuess?: boolean;
  /** 1-4 shortcut, shown discreetly on desktop. */
  shortcut?: number;
  variant?: 'choice' | 'other';
  onClick?: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  optionId?: string;
  className?: string;
}

/** Every choice fills mint while pressed, so a tap always shows which answer it gave. */
const PRESS = 'active:border-transparent active:bg-mint active:text-mint-foreground';

function stateClasses(variant: 'choice' | 'other', selected: boolean, bestGuess: boolean): string {
  if (variant === 'other') return 'border-dashed text-muted-foreground hover:text-foreground';
  if (selected) {
    return 'border-transparent bg-mint text-mint-foreground hover:bg-mint/90 hover:border-transparent';
  }
  // The best guess leads, but must not look already chosen: a clear outline
  // and a light mint tint, filled only on press or selection.
  if (bestGuess) return cn('border-positive bg-mint-tint hover:bg-mint-tint/70', PRESS);
  return PRESS;
}

/** What a screen reader hears after the label: best guess, then the hint. */
function optionNotes(bestGuess: boolean, hint: string | undefined): string {
  return [bestGuess ? 'Best guess.' : null, hint ?? null].filter((n) => n !== null).join(' ');
}

function hintTone(selected: boolean, bestGuess: boolean): string {
  if (selected) return 'text-mint-foreground/75';
  // On the mint tint the lighter subtle tone falls under 4.5:1 in dark; muted keeps AA.
  return bestGuess ? 'text-muted-foreground' : 'text-subtle';
}

/**
 * One-tap answer button for a question card. Its accessible name is exactly the option label
 * (stable for assistive tech and tests); the hint and best-guess notes describe it. A void
 * option opens a ConfirmSheet from its caller; it never arms itself for a second tap.
 */
export function OptionButton({
  label,
  hint,
  selected = false,
  bestGuess = false,
  shortcut,
  variant = 'choice',
  onClick,
  disabled = false,
  optionId,
  className,
}: OptionButtonProps) {
  const hydrated = useHydrated();
  const descId = useId();
  const notes = optionNotes(bestGuess, hint);
  return (
    <Button
      type="button"
      variant="outline"
      onClick={onClick}
      disabled={disabled || !hydrated}
      aria-busy={!hydrated}
      data-option-id={optionId}
      data-selected={selected}
      aria-label={label}
      aria-describedby={notes === '' ? undefined : descId}
      aria-keyshortcuts={shortcut === undefined ? undefined : String(shortcut)}
      className={cn(
        // 48 px on touch; a mouse needs less (WCAG 2.5.8 asks 24), which keeps desktop Home in view.
        'h-auto min-h-12 w-full justify-start gap-3 px-4 py-2.5 text-left whitespace-normal pointer-fine:min-h-10 pointer-fine:py-2',
        stateClasses(variant, selected, bestGuess),
        className,
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col" aria-hidden="true">
        {/* Read by its aria-label; shown with its amounts kept whole ("Yes, Rs 30.00 is a fee"). */}
        <span className="font-medium">
          <MoneyProse text={label} />
        </span>
        {hint === undefined ? null : (
          <span className={cn('text-sm font-normal', hintTone(selected, bestGuess))}>{hint}</span>
        )}
      </span>
      {bestGuess ? (
        // Seen, not read twice: screen readers hear "Best guess." from the description.
        <span
          aria-hidden="true"
          className={cn(
            'shrink-0 text-xs font-medium',
            selected ? 'text-mint-foreground/80' : 'text-positive',
          )}
        >
          Best guess
        </span>
      ) : null}
      {notes === '' ? null : (
        <span id={descId} className="sr-only">
          {notes}
        </span>
      )}
      {shortcut === undefined ? null : (
        <Kbd
          className={cn('hidden bg-transparent lg:inline-flex', selected && 'text-mint-foreground/70')}
          aria-hidden="true"
        >
          {shortcut}
        </Kbd>
      )}
    </Button>
  );
}
