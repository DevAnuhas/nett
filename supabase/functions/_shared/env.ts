/**
 * The only module in the Edge Functions that reads the environment (ARCHITECTURE.md §8.7): once,
 * at cold start, through the pure parse in env-parse.ts. A missing required variable fails the
 * function loudly instead of a request; a warning (an optional variable read as unset) is the
 * function's one log line about it, never the value.
 */
import { parseFunctionEnv } from './env-parse.ts';
import type { FunctionEnv } from './env-parse.ts';

export type { FunctionEnv } from './env-parse.ts';

export function functionEnv(): FunctionEnv {
  const { env, warnings } = parseFunctionEnv((name) => Deno.env.get(name));
  for (const warning of warnings) {
    // oxlint-disable-next-line no-console -- the function's log sink (the platform collects stderr)
    console.error(warning);
  }
  return env;
}
