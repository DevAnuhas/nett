'use client';
import { useId } from 'react';
import type { ChangeEvent } from 'react';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { LiveNotice } from './live-notice';
import type { NoticeText } from './live-notice';

interface CodeFieldProps {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  /** Take focus on mount: the one thing to do once the code was just sent. */
  focusFirst: boolean;
  /** Why the last code was refused, or null: announced, and read with the field. */
  refused: NoticeText | null;
}

/** The 6-digit code field, and why the last code was refused, tied to it. */
export function CodeField({ value, onChange, focusFirst, refused }: CodeFieldProps) {
  const refusedId = useId();
  return (
    <>
      <Field data-invalid={refused !== null}>
        <FieldLabel htmlFor="code">Code</FieldLabel>
        <Input
          id="code"
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]{6}"
          value={value}
          onChange={onChange}
          // oxlint-disable-next-line jsx-a11y/no-autofocus -- the one thing to do on this step is type the code
          autoFocus={focusFirst}
          required
          aria-invalid={refused !== null}
          aria-describedby={refused === null ? undefined : refusedId}
          className="h-14 text-center font-mono text-2xl tracking-[0.35em]"
        />
      </Field>
      {refused === null ? null : <LiveNotice id={refusedId} notice={refused} />}
    </>
  );
}
