/** Statement self-consistency (ARCHITECTURE.md §5.2 step 3). */
import type { Minor, ParsedStatement } from '../types.ts';

export type SelfCheckFailure =
  | {
      kind: 'row_balance';
      seq: number;
      txnDate: string;
      description: string;
      expected: Minor;
      printed: Minor;
      difference: Minor;
    }
  | { kind: 'closing'; expected: Minor; printed: Minor; difference: Minor };

export interface SelfCheck {
  ok: boolean;
  rowsChecked: number;
  failure?: SelfCheckFailure;
}

/**
 * running = opening; for each row running += amount; a printed balance must equal running;
 * finally running must equal closing. The first failure is reported with difference = printed - expected.
 */
export function selfCheck(statement: ParsedStatement): SelfCheck {
  let running = statement.opening;
  let rowsChecked = 0;
  for (const row of statement.rows) {
    running += row.amount;
    if (!Number.isSafeInteger(running)) throw new RangeError('running balance overflow');
    rowsChecked += 1;
    if (row.balance !== null && row.balance !== running) {
      return {
        ok: false,
        rowsChecked,
        failure: {
          kind: 'row_balance',
          seq: row.seq,
          txnDate: row.txnDate,
          description: row.description,
          expected: running,
          printed: row.balance,
          difference: row.balance - running,
        },
      };
    }
  }
  if (running !== statement.closing) {
    return {
      ok: false,
      rowsChecked,
      failure: {
        kind: 'closing',
        expected: running,
        printed: statement.closing,
        difference: statement.closing - running,
      },
    };
  }
  return { ok: true, rowsChecked };
}
