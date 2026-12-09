'use client';
import { useCallback, useId, useState } from 'react';
import type { ChangeEvent, SubmitEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { matchesTypedPhrase } from '@nett/core/typed-phrase.ts';

interface ConfirmActionsProps {
  confirmLabel: string;
  cancelLabel: string;
  tone: 'default' | 'destructive';
  typedPhrase?: string;
  pending: boolean;
  /** Called with what was typed in the phrase field ('' when no phrase is asked for). */
  onConfirm: (typed: string) => void;
  onCancel: () => void;
}

/**
 * The ConfirmSheet's form: the typed phrase (when asked for), then Cancel and the outcome-labelled
 * confirm button. Focus starts on the phrase field, else on Cancel, never on the action itself,
 * so a stray Enter or double tap cannot confirm. Enter in the field confirms once it matches.
 */
export function ConfirmActions({
  confirmLabel,
  cancelLabel,
  tone,
  typedPhrase,
  pending,
  onConfirm,
  onCancel,
}: ConfirmActionsProps) {
  const inputId = useId();
  const [typed, setTyped] = useState('');
  const typing = typedPhrase !== undefined;
  const confirmed = !typing || matchesTypedPhrase(typed, typedPhrase);
  const handleTyped = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setTyped(event.currentTarget.value);
  }, []);
  const handleSubmit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (confirmed && !pending) onConfirm(typing ? typed : '');
    },
    [confirmed, onConfirm, pending, typed, typing],
  );

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      {typing ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor={inputId} className="text-base font-normal">
            <span>
              Type <strong className="font-semibold">{typedPhrase}</strong> to confirm
            </span>
          </Label>
          <Input
            id={inputId}
            value={typed}
            onChange={handleTyped}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            disabled={pending}
            data-autofocus
          />
        </div>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={pending}
          data-autofocus={typing ? undefined : true}
          className="w-full sm:w-auto"
        >
          {cancelLabel}
        </Button>
        <Button
          type="submit"
          variant={tone === 'destructive' ? 'destructive' : 'default'}
          disabled={!confirmed || pending}
          aria-busy={pending}
          // The outcome can name something long ("Revoke <device>"): it wraps, never runs out.
          wrap
          className="w-full sm:w-auto"
        >
          {confirmLabel}
        </Button>
      </div>
    </form>
  );
}
