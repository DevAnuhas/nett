/** Typed errors use-cases throw. Adapters (web, MCP, ingest) map them to responses. */
export type NettErrorCode =
  | 'not_found'
  | 'invalid_input'
  | 'permission_denied' // e.g. read-scoped token attempting a write, demo workspace restrictions
  | 'conflict' // e.g. question already answered
  | 'unsupported' // e.g. statement format not recognised
  | 'rate_limited'
  | 'not_implemented';

export class NettError extends Error {
  readonly code: NettErrorCode;
  readonly detail?: Record<string, unknown>;
  constructor(code: NettErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'NettError';
    this.code = code;
    this.detail = detail;
  }
}

export const notImplemented = (fn: string): never => {
  throw new NettError('not_implemented', `${fn} is not implemented yet`);
};

/** For stubs: a rejected promise, so callers see the same failure mode as a real async use-case. */
export async function notImplementedAsync(fn: string): Promise<never> {
  throw new NettError('not_implemented', `${fn} is not implemented yet`);
}
