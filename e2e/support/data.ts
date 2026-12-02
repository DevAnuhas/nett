/** Reading MCP tool payloads without assuming more structure than the contract pins. */
export function field(obj: unknown, key: string): unknown {
  return typeof obj === 'object' && obj !== null ? Reflect.get(obj, key) : undefined;
}

/** Finds the first array of objects in a payload (tools may wrap lists, e.g. { accounts: [...] }). */
export function firstList(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null);
  }
  if (typeof payload === 'object' && payload !== null) {
    for (const value of Object.values(payload)) {
      if (Array.isArray(value)) return firstList(value);
    }
  }
  return [];
}

/** Minor units of the first balance of an AccountSummary-like object. */
export function balanceMinor(account: Record<string, unknown>): number | null {
  const { balances } = account;
  const first: unknown = Array.isArray(balances) ? balances[0] : undefined;
  const minor = field(first, 'minor');
  return typeof minor === 'number' ? minor : null;
}
