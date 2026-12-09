'use client';
import { useCallback, useId, useMemo, useState } from 'react';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { ChoiceList } from './choice/choice-list';
import type { ChoiceSearch } from './choice/choice-list';
import { ChoicePopup } from './choice/choice-popup';
import { ChoicePopupContent } from './choice/choice-popup-content';
import { ChoiceTrigger } from './choice/choice-trigger';
import { OptionContent } from './choice/option-content';

export interface SelectOption {
  value: string;
  label: string;
  /** A quieter second line under the label. */
  description?: string;
}

interface SelectProps {
  /** The field's label and the combobox's accessible name. */
  label: string;
  options: readonly SelectOption[];
  /** Controlled value; leave undefined to let the Select keep its own (with defaultValue). */
  value?: string | null;
  defaultValue?: string | null;
  onValueChange?: (value: string) => void;
  /** Submits the value with the surrounding form. */
  name?: string;
  /** Shown in the trigger before anything is chosen. */
  placeholder?: string;
  hint?: string;
  /** 'field': label above, full width. 'chip': a compact filter whose label is for screen readers. */
  variant?: 'field' | 'chip';
  /** A search field over a long list ("Search time zones"). */
  searchLabel?: string;
  disabled?: boolean;
  className?: string;
}

function labelOf(options: readonly SelectOption[], value: string | null): string | null {
  return options.find((o) => o.value === value)?.label ?? null;
}

function optionName(option: SelectOption): string {
  return option.description === undefined ? option.label : `${option.label}, ${option.description}`;
}

function optionKey(option: SelectOption): string {
  return option.value;
}

function filterOptions(options: readonly SelectOption[], query: string): SelectOption[] {
  const words = query
    .toLowerCase()
    .split(/\s+/u)
    .filter((w) => w !== '');
  return options.filter((o) => {
    const text = optionName(o).toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

function renderOption(option: SelectOption, selected: boolean) {
  return <OptionContent label={option.label} description={option.description} selected={selected} />;
}

/**
 * Choose one of a list (UI run 6: no native <select> anywhere). The trigger is [combobox] named by
 * the label and shows the chosen option; it opens a bottom sheet on phones and a popover from
 * 768 px with an [option] per choice (and a search field for long lists).
 */
export function Select({
  label,
  options,
  value,
  defaultValue = null,
  onValueChange,
  name,
  placeholder = 'Choose',
  hint,
  variant = 'field',
  searchLabel,
  disabled = false,
  className,
}: SelectProps) {
  const labelId = useId();
  const hintId = useId();
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState<string | null>(defaultValue);
  const current = value === undefined ? own : value;
  const shown = labelOf(options, current);
  const search = useMemo<ChoiceSearch<SelectOption> | undefined>(
    () =>
      searchLabel === undefined
        ? undefined
        : { label: searchLabel, match: filterOptions, none: (q) => `Nothing matches “${q}”.` },
    [searchLabel],
  );
  const handleChoose = useCallback(
    (next: string) => {
      setOwn(next);
      setOpen(false);
      onValueChange?.(next);
    },
    [onValueChange],
  );
  const chip = variant === 'chip';

  return (
    // A chip is positioned so its visually hidden label (position absolute) is placed inside it, and
    // so inside a row that scrolls sideways; else the label escapes the row and widens the page.
    <div className={cn('flex flex-col gap-2', chip && 'relative shrink-0', className)}>
      <Label id={labelId} className={chip ? 'sr-only' : undefined}>
        {label}
      </Label>
      <ChoicePopup open={open} onOpenChange={setOpen} title={label}>
        <ChoiceTrigger
          labelId={labelId}
          open={open}
          describedBy={hint === undefined ? undefined : hintId}
          disabled={disabled}
          variant={variant}
        >
          <span className={cn('min-w-0 flex-1 break-words', shown === null && 'text-subtle')}>
            {shown ?? placeholder}
          </span>
        </ChoiceTrigger>
        <ChoicePopupContent>
          <ChoiceList
            items={options}
            keyOf={optionKey}
            nameOf={optionName}
            selectedKey={current}
            onChoose={handleChoose}
            listLabel={label}
            renderItem={renderOption}
            search={search}
          />
        </ChoicePopupContent>
      </ChoicePopup>
      {hint === undefined ? null : (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {name === undefined ? null : <input type="hidden" name={name} value={current ?? ''} />}
    </div>
  );
}
