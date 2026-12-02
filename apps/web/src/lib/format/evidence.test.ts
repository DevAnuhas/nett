import { describe, expect, it } from 'vitest';
import { evidenceWhen } from './evidence';

const TODAY = '2026-12-02';
const ZONE = 'Asia/Colombo';

describe('evidenceWhen', () => {
  it('says a statement row was imported then, without a time that could pass for the row’s', () => {
    expect(evidenceWhen('statement_row', '2026-12-02T03:32:00.000Z', TODAY, ZONE)).toBe('imported 2 Dec');
  });

  it('says when an SMS arrived, to the minute', () => {
    expect(evidenceWhen('sms', '2026-12-02T03:11:00.000Z', TODAY, ZONE)).toBe('received 2 Dec, 8:41 AM');
  });

  it('says when a receipt was attached and a note added', () => {
    expect(evidenceWhen('receipt', '2026-11-30T13:00:00.000Z', TODAY, ZONE)).toBe('attached 30 Nov, 6:30 PM');
    expect(evidenceWhen('manual', '2026-11-30T13:00:00.000Z', TODAY, ZONE)).toBe('added 30 Nov, 6:30 PM');
    expect(evidenceWhen('agent', '2026-11-30T13:00:00.000Z', TODAY, ZONE)).toBe('added 30 Nov, 6:30 PM');
  });

  it('uses the owner’s day, not UTC, near midnight', () => {
    expect(evidenceWhen('statement_row', '2026-11-30T19:00:00.000Z', TODAY, ZONE)).toBe('imported 1 Dec');
  });
});
