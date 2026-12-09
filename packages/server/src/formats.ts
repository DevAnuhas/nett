/**
 * Learned formats (docs/learned-formats.md, D-131): learning a statement layout, and whether this
 * runtime may. Reading with saved templates happens inside `imports.importStatement`.
 */
export { learnOffer, learnStatementFormat, LEARNED_BANK } from './formats/learn-statement.ts';
export type {
  FormatCaller,
  LearnAuditAction,
  LearnOffer,
  LearnStatementInput,
} from './formats/learn-statement.ts';
export { formatLearningOn, FORMAT_LEARNING } from './formats/config.ts';
export { learnSmsFormat } from './formats/learn-sms.ts';
export type { LearnSmsAuditAction, LearnSmsResult, SmsFormatCaller } from './formats/learn-sms.ts';
export { bindSmsSender, unbindSmsSender } from './formats/senders.ts';
export type { SmsSender } from './formats/senders.ts';
