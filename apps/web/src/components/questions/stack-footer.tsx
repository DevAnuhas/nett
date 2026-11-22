import { Button } from '@/components/ui/button';
import { ShortcutHints } from './shortcut-hints';

interface StackFooterProps {
  variant: 'home' | 'page';
  position: number;
  total: number;
  /** The front card's choices, for the number-key hint. */
  optionCount: number;
  onSkip: () => void;
}

/** Skip, plus either the keyboard hints (Questions page) or a quiet position (Home). */
export function StackFooter({ variant, position, total, optionCount, onSkip }: StackFooterProps) {
  return (
    <div className="flex items-center justify-between gap-3">
      {total > 1 ? (
        <Button
          variant="ghost"
          size="sm"
          className="-ml-3"
          onClick={onSkip}
          aria-keyshortcuts={variant === 'page' ? 'S' : undefined}
        >
          Skip for now
        </Button>
      ) : (
        <span />
      )}
      {variant === 'page' ? (
        <ShortcutHints optionCount={optionCount} />
      ) : (
        <span className="nett-amount text-sm text-subtle">
          {position} of {total}
        </span>
      )}
    </div>
  );
}
