'use client';
import { useCallback } from 'react';
import type { ChangeEvent, ChangeEventHandler } from 'react';
import { Select } from './select';

interface NativeSelectProps {
  /** Unused since UI run 6: the combobox is named by its label. Kept for existing callers. */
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

/** The part of a change event the old native select's callers read: the chosen value. */
function changeOf(value: string): ChangeEvent<HTMLSelectElement> {
  const element = { value };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- callers read only currentTarget.value / target.value (see NativeSelect)
  return { currentTarget: element, target: element } as unknown as ChangeEvent<HTMLSelectElement>;
}

/**
 * Compatibility (UI run 6): the old native <select>'s props over Nett's Select, so callers owned by
 * other streams (the Shortcut guide's device steps) keep working unchanged. onChange gets an event
 * whose currentTarget and target carry the chosen value, which is all those callers read. New code
 * uses Select directly.
 */
export function NativeSelect({
  name,
  label,
  options,
  defaultValue,
  value,
  onChange,
  hint,
  className,
}: NativeSelectProps) {
  const handleValue = useCallback(
    (next: string) => {
      onChange?.(changeOf(next));
    },
    [onChange],
  );
  return (
    <Select
      label={label}
      options={options}
      value={value}
      defaultValue={defaultValue ?? null}
      onValueChange={handleValue}
      name={name}
      hint={hint}
      className={className}
    />
  );
}
