'use client';
import { useCallback, useId, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import type { QuestionCard } from '@nett/server/contracts.ts';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { PickerData, PlaceOption } from '@/lib/data/types';
import type { CustomAnswer, PickerAnswer } from '@/lib/questions/answers';
import { PICKER_TAB_LABEL, pickerTabs, ruleSubject } from '@/lib/questions/card';
import type { PickerTab } from '@/lib/questions/card';
import { AssetSaleChoice } from './asset-sale-choice';
import { PlacePicker } from './place-picker';
import { VoidPicker } from './void-picker';

export type { PickerAnswer } from '@/lib/questions/answers';

interface SomethingElseSheetProps {
  question: QuestionCard | null;
  picker: PickerData | null;
  onOpenChange: (open: boolean) => void;
  onAnswer: (custom: PickerAnswer, saveAsRule: boolean, label: string) => void;
}

function placesFor(tab: PickerTab, picker: PickerData): PlaceOption[] {
  if (tab === 'category') return picker.categories;
  if (tab === 'income') return picker.incomeSources;
  if (tab === 'person') return picker.people;
  if (tab === 'transfer') return picker.accounts;
  return [];
}

function customFor(tab: PickerTab, id: string): CustomAnswer | null {
  if (tab === 'category') return { type: 'categorize', categoryId: id };
  if (tab === 'income') return { type: 'income', incomeAccountId: id };
  if (tab === 'person') return { type: 'person', personId: id };
  if (tab === 'transfer') return { type: 'transfer', toAccountId: id };
  return null;
}

/** File a question under anything: a category or income source, a person, an own account, or void it. */
export function SomethingElseSheet({ question, picker, onOpenChange, onAnswer }: SomethingElseSheetProps) {
  const tabs = useMemo(() => (question === null ? [] : pickerTabs(question)), [question]);
  const [tab, setTab] = useState<PickerTab>('category');
  const [remember, setRemember] = useState(true);
  const activeTab = tabs.includes(tab) ? tab : (tabs[0] ?? 'category');
  const subject = question === null ? null : ruleSubject(question);
  const rememberId = useId();

  const handleTab = useCallback(
    (value: string) => {
      const next = tabs.find((t) => t === value);
      if (next !== undefined) setTab(next);
    },
    [tabs],
  );

  const handleRemember = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setRemember(event.currentTarget.checked);
  }, []);

  const handlePlace = useCallback(
    (place: PlaceOption) => {
      const custom = customFor(activeTab, place.id);
      if (custom !== null) onAnswer(custom, remember, place.name);
    },
    [activeTab, onAnswer, remember],
  );

  const handleVoid = useCallback(
    (reason: string, label: string) => {
      onAnswer({ type: 'void', reason }, false, label);
    },
    [onAnswer],
  );

  return (
    <ResponsiveSheet
      open={question !== null}
      onOpenChange={onOpenChange}
      title="Something else"
      description={question?.prompt}
    >
      <div className="flex flex-col gap-4">
        <ToggleGroup
          type="single"
          value={activeTab}
          onValueChange={handleTab}
          aria-label="File it as"
          spacing={0}
          className="w-full rounded-md bg-muted p-0.5"
        >
          {tabs.map((t) => (
            <ToggleGroupItem key={t} value={t} className="flex-auto px-2.5">
              {PICKER_TAB_LABEL[t]}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {activeTab === 'void' ? (
          <VoidPicker onVoid={handleVoid} />
        ) : (
          <>
            {activeTab === 'income' ? <AssetSaleChoice onPick={onAnswer} /> : null}
            <PlacePicker
              tab={activeTab}
              places={picker === null ? null : placesFor(activeTab, picker)}
              onPick={handlePlace}
            />
            {subject === null ? null : (
              <div className="flex min-h-11 items-start gap-3 rounded-md p-1 text-sm">
                <input
                  id={rememberId}
                  type="checkbox"
                  checked={remember}
                  onChange={handleRemember}
                  aria-describedby={`${rememberId}-hint`}
                  className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]"
                />
                <div className="flex flex-col gap-0.5">
                  <label htmlFor={rememberId} className="cursor-pointer font-medium">
                    Remember for {subject}
                  </label>
                  <span id={`${rememberId}-hint`} className="text-subtle">
                    Saved as a rule, so the same question does not come back. You can undo it.
                  </span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </ResponsiveSheet>
  );
}
