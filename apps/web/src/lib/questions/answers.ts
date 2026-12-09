/** Custom answers the "Something else" sheet can send. */
import type { QuestionAnswer } from '@nett/core/types.ts';

export type CustomAnswer = Extract<QuestionAnswer, { custom: unknown }>['custom'];

/** What the "Something else" picker can send: exactly the contract's custom answers. */
export type PickerAnswer = CustomAnswer;

/** "Sold something (not income)": one-off, never a rule (DECISIONS: asset sales are never income). */
export const ASSET_SALE: PickerAnswer = { type: 'asset_sale' };

/** What the question stack submits for one answer: an option, or a custom answer from the picker. */
export type AnswerPayload =
  | { optionId: string; cashCountedMinor?: number; confirmNotDuplicate?: boolean }
  | { custom: PickerAnswer; saveAsRule: boolean };
