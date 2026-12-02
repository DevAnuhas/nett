import type { MouseEventHandler } from 'react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { cn } from '@/lib/utils';

interface OptionButtonProps {
  label: string;
  hint?: string;
  /** Keyboard selection (the best guess starts selected). */
  selected?: boolean;
  bestGuess?: boolean;
  /** Destructive option waiting for its confirming second tap. */
  armed?: boolean;
  /** 1-4 shortcut, shown discreetly on desktop. */
  shortcut?: number;
  variant?: 'choice' | 'other';
  onClick?: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  optionId?: string;
  className?: string;
}

function stateClasses(variant: 'choice' | 'other', selected: boolean, armed: boolean): string {
  if (armed) return '';
  if (variant === 'other') return 'border-dashed text-muted-foreground hover:text-foreground';
  if (selected) {
    return 'border-transparent bg-mint text-mint-foreground hover:bg-mint/90 hover:border-transparent';
  }
  return '';
}

/** One-tap answer button for a question card, on the shadcn Button. */
export function OptionButton({
  label,
  hint,
  selected = false,
  bestGuess = false,
  armed = false,
  shortcut,
  variant = 'choice',
  onClick,
  disabled = false,
  optionId,
  className,
}: OptionButtonProps) {
  return (
    <Button
      type="button"
      variant={armed ? 'destructive' : 'outline'}
      onClick={onClick}
      disabled={disabled}
      data-option-id={optionId}
      data-selected={selected}
      aria-keyshortcuts={shortcut === undefined ? undefined : String(shortcut)}
      className={cn(
        'h-auto min-h-12 w-full justify-start gap-3 px-4 py-2.5 text-left whitespace-normal',
        stateClasses(variant, selected, armed),
        className,
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{armed ? `Tap again to confirm: ${label}` : label}</span>
        {hint === undefined || armed ? null : (
          <span className={cn('text-sm font-normal', selected ? 'text-mint-foreground/75' : 'text-subtle')}>
            {hint}
          </span>
        )}
      </span>
      {bestGuess ? <span className="sr-only">(best guess)</span> : null}
      {shortcut === undefined ? null : (
        <Kbd className="hidden bg-transparent lg:inline-flex" aria-hidden="true">
          {shortcut}
        </Kbd>
      )}
    </Button>
  );
}
