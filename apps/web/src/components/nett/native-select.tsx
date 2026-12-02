import type { ChangeEventHandler } from 'react';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { cn } from '@/lib/utils';

interface NativeSelectProps {
  id: string;
  name: string;
  label: string;
  options: readonly { value: string; label: string }[];
  defaultValue?: string;
  value?: string;
  onChange?: ChangeEventHandler<HTMLSelectElement>;
  hint?: string;
  className?: string;
}

/** A native <select> for long lists (time zones) and phone-native pickers; styled like an input. */
export function NativeSelect({
  id,
  name,
  label,
  options,
  defaultValue,
  value,
  onChange,
  hint,
  className,
}: NativeSelectProps) {
  return (
    <Field className={className}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <select
        id={id}
        name={name}
        defaultValue={defaultValue}
        value={value}
        onChange={onChange}
        className={cn(
          'h-12 w-full rounded-md border border-input bg-card px-3.5 text-base text-foreground pointer-coarse:text-field',
          'focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
        )}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {hint === undefined ? null : <FieldDescription>{hint}</FieldDescription>}
    </Field>
  );
}
