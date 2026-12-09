'use client';
import { Check, Copy } from 'lucide-react';
import { useCallback, useState, useTransition } from 'react';
import type { FocusEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { showToast } from '@/lib/feedback/toasts';

interface CopyFieldProps {
  id: string;
  label: string;
  value: string;
  /** Accessible name of the copy button, e.g. 'Copy token'. */
  copyLabel: string;
  hint?: string;
  secret?: boolean;
  /** Long text (a sample message): shown whole over several lines, the button below it. */
  multiline?: boolean;
}

/** A read-only value with a copy button. Secrets get a monospace-free, select-all field. */
export function CopyField({
  id,
  label,
  value,
  copyLabel,
  hint,
  secret = false,
  multiline = false,
}: CopyFieldProps) {
  const [copied, setCopied] = useState(false);
  const [, startTransition] = useTransition();
  const handleCopy = useCallback(() => {
    startTransition(async () => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        showToast('Copied');
      } catch {
        showToast('Could not copy', 'Select the text and copy it yourself.');
      }
    });
  }, [value]);
  const handleFocus = useCallback((event: FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    event.currentTarget.select();
  }, []);
  const copyButton = (
    <Button
      type="button"
      variant="outline"
      onClick={handleCopy}
      aria-label={copyLabel}
      className={multiline ? 'self-start' : 'h-12 shrink-0'}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-hidden="true">{copied ? 'Copied' : 'Copy'}</span>
    </Button>
  );
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {multiline ? (
        <div className="flex flex-col gap-2">
          <Textarea
            id={id}
            value={value}
            readOnly
            onFocus={handleFocus}
            spellCheck={false}
            className="resize-none"
          />
          {copyButton}
        </div>
      ) : (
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
          {copyButton}
        </div>
      )}
      {hint === undefined ? null : <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}
