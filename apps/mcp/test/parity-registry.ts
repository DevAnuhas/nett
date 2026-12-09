/**
 * The handlers the parity build serves (test/app). The parity suite builds createNettMcpHandler with
 * each test's own options (key sets, pools, use-cases) in the test process; the built app looks the
 * handler up here by the header the suite's requests carry. Both share it through globalThis, as
 * the build bundles its own copy of this module.
 */
import type { WebHandler } from '../src/mount.ts';

export const PARITY_HEADER = 'x-nett-parity-handler';

const KEY = Symbol.for('nett.mcp.parity.handlers');

function isRegistry(value: unknown): value is Map<string, WebHandler> {
  return value instanceof Map;
}

export function parityHandlers(): Map<string, WebHandler> {
  const existing: unknown = Reflect.get(globalThis, KEY);
  if (isRegistry(existing)) return existing;
  const created = new Map<string, WebHandler>();
  Reflect.set(globalThis, KEY, created);
  return created;
}

/** The handler a parity request names; a 500 when it names none, so a wiring mistake fails loudly. */
export async function parityHandler(request: Request): Promise<Response> {
  const handler = parityHandlers().get(request.headers.get(PARITY_HEADER) ?? '');
  return handler === undefined
    ? Response.json({ error: 'no parity handler registered for this request' }, { status: 500 })
    : handler(request);
}
