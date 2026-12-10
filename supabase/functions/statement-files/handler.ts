/**
 * The PDF function's handler from its environment (docs/learned-formats.md §7.1, D-135): a caller
 * may present a key derived from any project secret key the function holds (the web derives from
 * its secret key, the app API and MCP from their storage key; statement-files-key.ts), which
 * env-parse.ts gathers as `projectSecretKeys`. The keys are derived once, awaited by the first
 * request (a function module has no top-level await). Apart from index.ts, which serves it with
 * the server's parts, so a test can show which keys it accepts: it imports nothing from them.
 */
import type { FunctionEnv } from '../_shared/env-parse.ts';

type Handler = (request: Request) => Promise<Response>;

/** What the function is built from (packages/server/src/platform), as this module uses them. */
export interface StatementFilesParts {
  /** createStatementFilesHandler. */
  handler: (deps: { keys: readonly string[]; onError: (name: string) => void }) => Handler;
  /** statementFilesKey: the key a caller derives from a secret key. */
  key: (secret: string) => Promise<string>;
}

export function statementFilesFunction(
  env: Pick<FunctionEnv, 'projectSecretKeys'>,
  parts: StatementFilesParts,
  onError: (name: string) => void,
): Handler {
  const keys = Promise.all(env.projectSecretKeys.map(async (secret) => parts.key(secret)));
  let handler: Handler | null = null;
  return async (request) => {
    handler ??= parts.handler({ keys: await keys, onError });
    return handler(request);
  };
}
