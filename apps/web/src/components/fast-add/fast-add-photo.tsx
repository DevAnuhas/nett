'use client';
import { Paperclip, X } from 'lucide-react';
import { useCallback, useId, useRef } from 'react';
import type { ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';

interface FastAddPhotoProps {
  photo: File | null;
  onPhoto: (photo: File | null) => void;
}

/**
 * Optional receipt photo, stored with the payment for the user's agent; Nett never reads it.
 * A Nett button opens the phone's camera or files (UI run 6: no browser-drawn file widget), and
 * the chosen file shows by name with a button to take it off again.
 */
export function FastAddPhoto({ photo, onPhoto }: FastAddPhotoProps) {
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const handleChoose = useCallback(() => {
    input.current?.click();
  }, []);
  const handleChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      onPhoto(event.currentTarget.files?.[0] ?? null);
    },
    [onPhoto],
  );
  const handleRemove = useCallback(() => {
    if (input.current !== null) input.current.value = '';
    onPhoto(null);
  }, [onPhoto]);

  return (
    <div className="flex flex-col gap-2">
      {photo === null ? (
        <Button
          type="button"
          variant="outline"
          onClick={handleChoose}
          aria-describedby={hintId}
          className="self-start"
        >
          <Paperclip aria-hidden="true" data-icon="inline-start" />
          Add a receipt photo
        </Button>
      ) : (
        <div className="flex min-h-11 items-center gap-2 rounded-md border bg-muted/50 py-1 pr-1 pl-3.5">
          <Paperclip aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm">{photo.name}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={handleRemove}
            aria-label={`Remove ${photo.name}`}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      )}
      <p id={hintId} className="text-sm text-muted-foreground">
        Optional. Nett keeps the photo with the payment. Your AI agent can read it; Nett never does.
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*,application/pdf"
        onChange={handleChange}
        aria-label="Receipt photo"
        className="sr-only"
        tabIndex={-1}
      />
    </div>
  );
}
