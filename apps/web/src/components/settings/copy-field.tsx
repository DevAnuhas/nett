'use client';
import { Check, Copy } from 'lucide-react';
import { useCallback, useState, useTransition } from 'react';
import type { FocusEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

interface CopyFieldProps {
  id: string;
  label: string;
  value: string;
  /** Accessible name of the copy button, e.g. 'Copy token'. */
  copyLabel: string;
  hint?: string;
  secret?: boolean;
}

/** A read-only value with a copy button. Secrets get a monospace-free, select-all field. */
export function CopyField({ id, label, value, copyLabel, hint, secret = false }: CopyFieldProps) {
  const [copied, setCopied] = useState(false);
  const [, startTransition] = useTransition();
  const handleCopy = useCallback(() => {
    startTransition(async () => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        toast('Copied');
      } catch {
        toast('Could not copy', { description: 'Select the text and copy it yourself.' });
      }
    });
  }, [value]);
  const handleFocus = useCallback((event: FocusEvent<HTMLInputElement>) => {
    event.currentTarget.select();
  }, []);
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex gap-2">
        <Input
          id={id}
          value={value}
          readOnly
          onFocus={handleFocus}
          spellCheck={false}
          autoComplete="off"
          className={secret ? 'font-medium tracking-tight' : undefined}
        />
        <Button
          type="button"
          variant="outline"
          onClick={handleCopy}
          aria-label={copyLabel}
          className="h-12 shrink-0"
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span aria-hidden="true">{copied ? 'Copied' : 'Copy'}</span>
        </Button>
      </div>
      {hint === undefined ? null : <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}
