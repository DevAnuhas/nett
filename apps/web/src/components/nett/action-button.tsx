import { Check } from 'lucide-react';
import type { MouseEventHandler } from 'react';
import { Button } from '@/components/ui/button';
import type { ActionStatus } from '@/lib/feedback/use-action-status';

interface ActionButtonProps {
  /** What it does ("Save profile"): the label, and the accessible name in every state. */
  label: string;
  /** Shown with a tick for a moment after it worked ("Saved"). */
  doneLabel: string;
  status: ActionStatus;
  type?: 'button' | 'submit';
  variant?: 'default' | 'outline' | 'secondary' | 'destructive';
  onClick?: MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  className?: string;
}

/**
 * A button that shows its action's state (UI run 6): pressed (the shared Button's press scale),
 * busy while it runs (aria-busy, a soft pulse, no second press), then a tick and the done label.
 * The accessible name stays the label throughout, so focus and tests never lose the button; the
 * outcome itself is announced by the toast that follows.
 */
export function ActionButton({
  label,
  doneLabel,
  status,
  type = 'button',
  variant = 'default',
  onClick,
  disabled = false,
  className,
}: ActionButtonProps) {
  return (
    <Button
      type={type}
      variant={variant}
      onClick={onClick}
      aria-label={label}
      aria-busy={status === 'pending'}
      disabled={disabled || status === 'pending'}
      data-status={status}
      className={className}
    >
      {status === 'done' ? (
        <>
          <Check aria-hidden="true" data-icon="inline-start" />
          {doneLabel}
        </>
      ) : (
        label
      )}
    </Button>
  );
}
