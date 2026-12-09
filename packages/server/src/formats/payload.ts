/**
 * The statement layout request (contracts-formats.ts, docs/learned-formats.md §2.1): the masked
 * sample core built, with the owner's name words removed from every cell. Nothing else goes.
 */
import type { StatementSample } from '@nett/core/formats/sample.ts';
import type { StatementLayoutRequest } from '../contracts-formats.ts';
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
