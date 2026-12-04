'use client';
import { useCallback, useMemo, useState } from 'react';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Segmented, SegmentedItem } from '@/components/nett/segmented';
import type { PickerData, PlaceOption } from '@/lib/data/types';
import type { CustomAnswer, PickerAnswer } from '@/lib/questions/answers';
import { PICKER_TAB_LABEL } from '@/lib/questions/card';
import type { PickerTab } from '@/lib/questions/card';
import type { PickerTarget } from '@/lib/questions/options';
import { AssetSaleChoice } from './asset-sale-choice';
import { PlaceStep } from './place-step';
import { VoidPicker } from './void-picker';

export type { PickerAnswer } from '@/lib/questions/answers';

interface SomethingElseSheetProps {
  /** One question or a whole group (picker-target.ts); null when closed. */
  target: PickerTarget | null;
  picker: PickerData | null;
  onOpenChange: (open: boolean) => void;
  onAnswer: (custom: PickerAnswer, saveAsRule: boolean, label: string) => void;
  /** Answered, the question's card leaves with this sheet: where focus goes then (the stack's next card). */
  returnFocus?: () => HTMLElement | null;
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
export function SomethingElseSheet({
  target,
  picker,
  onOpenChange,
  onAnswer,
  returnFocus,
}: SomethingElseSheetProps) {
  const tabs = useMemo(() => target?.tabs ?? [], [target]);
  const [tab, setTab] = useState<PickerTab>('category');
  const [remember, setRemember] = useState(true);
  const activeTab = tabs.includes(tab) ? tab : (tabs[0] ?? 'category');
  const subject = target?.subject ?? null;
  const alwaysRule = target?.alwaysRule === true;

  const handleTab = useCallback(
    (value: string) => {
      const next = tabs.find((t) => t === value);
      if (next !== undefined) setTab(next);
    },
    [tabs],
  );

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
      returnFocus={returnFocus}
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
          <VoidPicker onVoid={handleVoid} returnFocus={returnFocus} />
        ) : (
          <>
            {activeTab === 'income' && !alwaysRule ? <AssetSaleChoice onPick={onAnswer} /> : null}
            <PlaceStep
              tab={activeTab}
              places={picker === null ? null : placesFor(activeTab, picker)}
              onPick={handlePlace}
              subject={subject}
              alwaysRule={alwaysRule}
              remember={remember}
              onRemember={setRemember}
            />
          </>
        )}
      </div>
    </ResponsiveSheet>
  );
}
