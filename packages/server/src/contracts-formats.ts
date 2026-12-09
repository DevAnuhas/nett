/**
 * The model boundary of learned formats (docs/learned-formats.md §2, D-131): exactly what Nett sends
 * to OpenAI to learn a layout, and what it reads back. Split out of contracts-ai-model.ts;
 * contracts.ts exports every name. Pinned like the AI contract: a field added to a request fails
 * the type test in packages/server/test/unit/formats/contract.test.ts and needs a new disclosure
 * version (`@nett/core/ai-disclosure.ts`).
 *
 * Rules every request follows:
 * - no digit: every decimal digit of every cell is '#' (core `maskDigits`), shape-preserving;
 * - the owner's name words are removed from every cell;
 * - no file name, no account, no bank, no history: the cells and the container only;
 * - every cell is untrusted data, never an instruction.
 */
import type { SmsTemplateOutput } from '@nett/core/formats/sms.ts';
import type { StatementLayoutOutput } from '@nett/core/formats/statement-template.ts';
import type { TableContainer } from '@nett/core/formats/table.ts';
import type { ModelAnswer } from './contracts-ai-model.ts';

export type { StatementLayoutOutput } from '@nett/core/formats/statement-template.ts';
export type { SmsTemplateOutput } from '@nett/core/formats/sms.ts';

/** Everything the statement layout call sends. */
export interface StatementLayoutRequest {
  container: TableContainer;
  /**
   * The rows above the table, its header and its first data rows (core `statementSample`): at most
   * 19 rows of at most 12 cells of at most 60 characters, every digit '#'.
   */
  rows: string[][];
}

/**
 * Everything the SMS wording call sends: one message from a bank's sender, after one-time codes and
 * security messages were dropped (core `isSecurityText`), every digit '#' (core `maskSmsExample`).
 */
export interface SmsTemplateRequest {
  /**
   * The sender in `normalizeSender`'s one form, masked as the message is: a number the person bound
   * (D-132) goes as '+###########', never as its digits.
   */
  sender: string;
  /** The masked message, at most 400 characters. */
  text: string;
}

/**
 * The only thing that talks to OpenAI about formats. Rejects like `AiModelPort`: `timeout` when the
 * signal aborts, `outage` on anything else, an answer outside the schema included. Present in
 * `AiPorts` only while format learning is on (formats/config.ts `formatLearningOn`).
 */
export interface FormatModelPort {
  learnStatementLayout: (
    request: StatementLayoutRequest,
    signal: AbortSignal,
  ) => Promise<ModelAnswer<StatementLayoutOutput>>;
  learnSmsTemplate: (
    request: SmsTemplateRequest,
    signal: AbortSignal,
  ) => Promise<ModelAnswer<SmsTemplateOutput>>;
}
