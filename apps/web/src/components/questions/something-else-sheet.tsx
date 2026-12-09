'use client';
// oxlint-disable import/max-dependencies -- keep the existing answer pickers with their shared sheet lifecycle
import { useCallback, useRef, useState } from 'react';
import type { ConfirmResult, RememberOffer } from '@nett/server/contracts-ai.ts';
import { ResponsiveSheet } from '@/components/nett/responsive-sheet';
import { Segmented, SegmentedItem } from '@/components/nett/segmented';
import type { PickerData, PlaceOption } from '@/lib/data/types';
import type { CustomAnswer, PickerAnswer } from '@/lib/questions/answers';
import { PICKER_TAB_LABEL } from '@/lib/questions/options';
import type { PickerTab, PickerTarget } from '@/lib/questions/options';
import { useProposalWords } from '@/lib/questions/use-proposal-words';
import { AiQuestionPanel } from './ai-question-panel';
import { AssetSaleChoice } from './asset-sale-choice';
import { PlaceStep } from './place-step';
import { ProposalConfirmed } from './proposal-confirmed';
import { VoidPicker } from './void-picker';

export type { PickerAnswer } from '@/lib/questions/answers';

interface SomethingElseSheetProps {
  /** One question or a whole group (picker-target.ts); null when closed. */
  target: PickerTarget | null;
  picker: PickerData | null;
  canExplain?: boolean;
  onOpenChange: (open: boolean) => void;
  onAnswer: (custom: PickerAnswer, saveAsRule: boolean, label: string) => void;
  /** Answered, the question's card leaves with this sheet: where focus goes then (the stack's next card). */
  returnFocus?: () => HTMLElement | null;
  /** Today in the owner's time zone, by the server's clock (the AI preview's dates). */
  today: string;
}

const CLOSED_PICKER: Pick<PickerTarget, 'ai' | 'tabs' | 'subject' | 'alwaysRule'> = {
  tabs: [],
  subject: null,
  alwaysRule: false,
};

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
  canExplain = false,
  onOpenChange,
  onAnswer,
  returnFocus,
  today,
}: SomethingElseSheetProps) {
  const { ai, tabs, subject, alwaysRule } = target ?? CLOSED_PICKER;
  const words = useProposalWords(ai?.questionId ?? null);
  const resetWords = words.reset;
  const [confirmation, setConfirmation] = useState<{
    result: ConfirmResult;
    offer: RememberOffer | null;
    refresh: () => void;
  } | null>(null);
  const [confirmationError, setConfirmationError] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const writingRef = useRef(false);
  const [tab, setTab] = useState<PickerTab>('category');
  const [remember, setRemember] = useState(true);
  const activeTab = tabs.includes(tab) ? tab : (tabs[0] ?? 'category');

  const handleTab = useCallback(
    (value: string) => {
      const next = tabs.find((t) => t === value);
      if (next !== undefined) setTab(next);
    },
    [tabs],
  );

  const answerManually = useCallback(
    (custom: PickerAnswer, saveAsRule: boolean, label: string) => {
      resetWords();
      setConfirmationError(null);
      onAnswer(custom, saveAsRule, label);
    },
    [onAnswer, resetWords],
  );

  const handlePlace = useCallback(
    (place: PlaceOption) => {
      const custom = customFor(activeTab, place.id);
      if (custom !== null) answerManually(custom, alwaysRule || remember, place.name);
    },
    [activeTab, alwaysRule, answerManually, remember],
  );

  const handleVoid = useCallback(
    (reason: string, label: string) => {
      answerManually({ type: 'void', reason }, false, label);
    },
    [answerManually],
  );

  const close = useCallback(
    (open: boolean) => {
      if (!open && writingRef.current) return;
      onOpenChange(open);
      if (!open) {
        setConfirmationError(null);
        resetWords();
      }
      if (!open && confirmation !== null) {
        confirmation.refresh();
        setConfirmation(null);
      }
    },
    [onOpenChange, confirmation, resetWords],
  );
  const onWritingChange = useCallback((next: boolean) => {
    writingRef.current = next;
    setWriting(next);
    if (next) setConfirmationError(null);
  }, []);
  const committed = useCallback((result: ConfirmResult, offer: RememberOffer | null, refresh: () => void) => {
    setConfirmation({ result, offer, refresh });
  }, []);
  const done = useCallback(() => {
    close(false);
  }, [close]);

  return (
    <ResponsiveSheet
      open={target !== null}
      dismissible={!writing}
      onOpenChange={close}
      title="Something else"
      description={target?.prompt}
      returnFocus={returnFocus}
    >
      <div className="flex flex-col gap-4">
        {confirmation === null ? null : (
          <ProposalConfirmed result={confirmation.result} rememberOffer={confirmation.offer} onDone={done} />
        )}
        {ai === undefined || confirmation !== null ? null : (
          <AiQuestionPanel
            key={ai.questionId}
            words={words}
            remembered={ai.remembered}
            canExplain={canExplain}
            confirming={writing}
            onWritingChange={onWritingChange}
            onRefused={setConfirmationError}
            onCommitted={committed}
            today={today}
          />
        )}
        {confirmationError === null ? null : (
          <output className="text-sm text-muted-foreground">{confirmationError}</output>
        )}
        {confirmation !== null || writing ? null : (
          <>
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
                {activeTab === 'income' && !alwaysRule ? <AssetSaleChoice onPick={answerManually} /> : null}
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
          </>
        )}
      </div>
    </ResponsiveSheet>
  );
}
