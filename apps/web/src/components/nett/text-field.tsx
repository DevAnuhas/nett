import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';

interface TextFieldProps {
  id: string;
  name: string;
  label: string;
  placeholder?: string;
  hint?: string;
  required?: boolean;
  inputMode?: 'text' | 'numeric';
  maxLength?: number;
}

/** A labelled single-line text input (uncontrolled, autocomplete off: names, ids, numbers). */
export function TextField({
  id,
  name,
  label,
  placeholder,
  hint,
  required,
  inputMode,
  maxLength,
}: TextFieldProps) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        name={name}
        placeholder={placeholder}
        required={required}
        inputMode={inputMode}
        maxLength={maxLength}
        autoComplete="off"
        aria-describedby={hint === undefined ? undefined : `${id}-hint`}
      />
      {hint === undefined ? null : <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>}
    </Field>
  );
}
