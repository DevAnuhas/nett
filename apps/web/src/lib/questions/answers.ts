/** Custom answers the "Something else" sheet can send. */
import type { QuestionAnswer } from '@nett/core/types.ts';

export type CustomAnswer = Extract<QuestionAnswer, { custom: unknown }>['custom'];

/**
 * ADAPTER, remove at merge: "Sold something (not income)" is landing in the engine as an additive
 * `{ type: 'asset_sale' }` custom answer. Until QuestionAnswer has it, the web widens the type here
 * and lib/questions/answer-input.ts routes it. Once the contract has it, PickerAnswer === CustomAnswer.
 */
export interface AssetSaleAnswer {
  type: 'asset_sale';
}

export type PickerAnswer = CustomAnswer | AssetSaleAnswer;

export const ASSET_SALE: AssetSaleAnswer = { type: 'asset_sale' };

/** What the question stack submits for one answer: an option, or a custom answer from the picker. */
export type AnswerPayload =
  | { optionId: string; cashCountedMinor?: number }
  | { custom: PickerAnswer; saveAsRule: boolean };
