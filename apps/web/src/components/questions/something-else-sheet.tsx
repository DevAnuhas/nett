'use client';
import { useCallback, useId, useMemo, useState } from 'react';
import type { ChangeEvent } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Segmented, SegmentedItem } from '@/components/nett/segmented';
import type { PickerData, PlaceOption } from '@/lib/data/types';
import type { CustomAnswer, PickerAnswer } from '@/lib/questions/answers';
import { PICKER_TAB_LABEL } from '@/lib/questions/card';
import type { PickerTab } from '@/lib/questions/card';
import type { PickerTarget } from '@/lib/questions/options';
import { AssetSaleChoice } from './asset-sale-choice';
import { PlacePicker } from './place-picker';
import { VoidPicker } from './void-picker';

export type { PickerAnswer } from '@/lib/questions/answers';

interface SomethingElseSheetProps {
  /** One question or a whole group (picker-target.ts); null when closed. */
  target: PickerTarget | null;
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

/**
 * File a question under anything: a category or income source, a person, an own account, or void
 * it. A group is filed only where a rule can follow, and its rule is always saved.
 */
export function SomethingElseSheet({ target, picker, onOpenChange, onAnswer }: SomethingElseSheetProps) {
  const tabs = useMemo(() => target?.tabs ?? [], [target]);
  const [tab, setTab] = useState<PickerTab>('category');
  const [remember, setRemember] = useState(true);
  const activeTab = tabs.includes(tab) ? tab : (tabs[0] ?? 'category');
  const subject = target?.subject ?? null;
  const alwaysRule = target?.alwaysRule === true;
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
      if (custom !== null) onAnswer(custom, alwaysRule || remember, place.name);
    },
    [activeTab, alwaysRule, onAnswer, remember],
  );

  const handleVoid = useCallback(
    (reason: string, label: string) => {
      onAnswer({ type: 'void', reason }, false, label);
    },
    [onAnswer],
  );

  return (
    <ResponsiveSheet
      open={target !== null}
      onOpenChange={onOpenChange}
      title="Something else"
      description={target?.prompt}
    >
      <div className="flex flex-col gap-4">
        <Segmented label="File it as" value={activeTab} onValueChange={handleTab}>
          {tabs.map((t) => (
            <SegmentedItem key={t} value={t} className="px-2.5">
              {PICKER_TAB_LABEL[t]}
            </SegmentedItem>
          ))}
        </Segmented>
        {activeTab === 'void' ? (
          <VoidPicker onVoid={handleVoid} />
        ) : (
          <>
            {activeTab === 'income' && !alwaysRule ? <AssetSaleChoice onPick={onAnswer} /> : null}
            <PlacePicker
              tab={activeTab}
              places={picker === null ? null : placesFor(activeTab, picker)}
              onPick={handlePlace}
            />
            {subject !== null && alwaysRule ? (
              <p className="rounded-md bg-muted px-3.5 py-3 text-sm text-muted-foreground">
                Saved as a rule for {subject}, so it files every one of them now and next time. You can undo
                it.
              </p>
            ) : null}
            {subject === null || alwaysRule ? null : (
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
