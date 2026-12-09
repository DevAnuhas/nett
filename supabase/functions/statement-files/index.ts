/**
 * Reads PDF statements, and nothing else (docs/learned-formats.md §7.1, D-135). A thin adapter: the
 * endpoint is createStatementFilesHandler (packages/server), tested in Node. Every PDF is the
 * person's upload and treated as hostile, so reading runs here, in a function of its own: a file
 * that uses up a worker's CPU or memory can only fail other PDF reads, never the app API or MCP,
 * and only this function's bundle carries PDF.js. No database, no storage, no model.
 *
 * Only the app API and MCP call it, with a key derived from the project's secret key
 * (statement-files-client.ts). Served at /functions/v1/statement-files.
 */
import { createStatementFilesHandler } from '@nett/server/platform/statement-files-http.ts';
import { statementFilesKey } from '@nett/server/platform/statement-files-client.ts';
import { functionEnv } from '../_shared/env.ts';

const env = functionEnv();
// Derived once, awaited by the first request (no top-level await in a function module).
const key = env.storageKey === null ? Promise.resolve(null) : statementFilesKey(env.storageKey);
let handler: ((request: Request) => Promise<Response>) | null = null;

Deno.serve(async (request) => {
  handler ??= createStatementFilesHandler({
    key: await key,
    onError: (name) => {
      // Never the request or the file: only what failed. The function's one log line.
      // oxlint-disable-next-line no-console -- the one log sink of this function
      console.error('statement-files error', name);
    },
  });
  return handler(request);
});
