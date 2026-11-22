'use client';
import type { ChangeEvent } from 'react';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

/** Optional receipt photo. Stored with the payment for the user's agent; nett never reads it. */
export function FastAddPhoto({ onPhoto }: { onPhoto: (event: ChangeEvent<HTMLInputElement>) => void }) {
  return (
    <Field>
      <FieldLabel htmlFor="fast-add-photo">Receipt photo (optional)</FieldLabel>
      <Input
        id="fast-add-photo"
        type="file"
        accept="image/*,application/pdf"
        onChange={onPhoto}
        className="pt-2.5"
      />
      <FieldDescription>
        nett keeps the photo with the payment. Your AI agent can read it; nett never does.
      </FieldDescription>
    </Field>
  );
}
