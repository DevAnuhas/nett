/**
 * What learning sends (contracts-formats.ts, docs/learned-formats.md §2): the statement layout
 * request (the masked sample core built, the owner's name words removed from every cell) and the SMS
 * wording request (the masked message and its sender, masked too). Nothing else goes.
 */
import { maskValues } from '@nett/core/formats/sample.ts';
import type { StatementSample } from '@nett/core/formats/sample.ts';
import type { SmsTemplateRequest, StatementLayoutRequest } from '../contracts-formats.ts';
import { nameTokens, withoutName } from '../ai/scrub.ts';

/** Any number character, any script: core masks every one, so none may reach a request. */
const DIGIT = /\p{N}/u;

/** Thrown when a request would carry a digit: core masks every one, so this is a bug, never sent. */
export class UnmaskedDigitError extends Error {
  constructor() {
    super('a learning request still had a digit');
    this.name = 'UnmaskedDigitError';
  }
}

export function statementLayoutRequest(
  sample: StatementSample,
  ownerName: string | null,
): StatementLayoutRequest {
  const tokens = nameTokens(ownerName);
  const rows = sample.rows.map((row) => row.map((cell) => withoutName(cell, tokens, { keepMask: true })));
  if (rows.some((row) => row.some((cell) => DIGIT.test(cell)))) throw new UnmaskedDigitError();
  return { container: sample.container, rows };
}

/**
 * The SMS wording request. `masked` is core's `maskSmsExample`; the sender is masked here, since a
 * sender the person bound can be a phone number (D-132), and the disclosure promises none goes.
 */
export function smsTemplateRequest(sender: string, masked: string): SmsTemplateRequest {
  const request = { sender: maskValues(sender), text: masked };
  if (DIGIT.test(request.sender) || DIGIT.test(request.text)) throw new UnmaskedDigitError();
  return request;
}
