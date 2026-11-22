'use client';
import { useCallback } from 'react';
import type { ActionResult } from '@/lib/data/result';
import { ConfirmButton } from './confirm-button';

interface PasskeyRemoveProps {
  id: string;
  name: string;
  onRemove: (id: string) => Promise<ActionResult<null>>;
}

export function PasskeyRemove({ id, name, onRemove }: PasskeyRemoveProps) {
  const handleConfirm = useCallback(async () => onRemove(id), [id, onRemove]);
  return (
    <ConfirmButton
      label={`Remove passkey ${name}`}
      visibleLabel="Remove"
      title="Remove this passkey?"
      description="You can still sign in with an email link, and add the passkey again later."
      done="Passkey removed"
      onConfirm={handleConfirm}
    />
  );
}
