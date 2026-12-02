/**
 * Statement self-consistency (ARCHITECTURE.md §5.2 step 3a), as a test oracle for parsers and the
 * scenario generator: opening + rows must equal every printed balance and the closing balance.
 */
import type { Minor, ParsedStatement } from '../../src/types.ts';

export type SelfCheck =
  | { ok: true }
  | { ok: false; kind: 'row_balance'; seq: number; expected: Minor; printed: Minor; difference: Minor }
  | { ok: false; kind: 'closing'; expected: Minor; printed: Minor; difference: Minor };

/** difference = printed - expected. */
export function selfCheck(statement: ParsedStatement): SelfCheck {
  let running = statement.opening;
  for (const row of statement.rows) {
    running += row.amount;
    if (row.balance !== null && row.balance !== running) {
      return {
        ok: false,
        kind: 'row_balance',
        seq: row.seq,
        expected: running,
        printed: row.balance,
        difference: row.balance - running,
      };
    }
  }
  if (running !== statement.closing) {
    return {
      ok: false,
      kind: 'closing',
      expected: running,
      printed: statement.closing,
      difference: statement.closing - running,
    };
  }
  return { ok: true };
}
