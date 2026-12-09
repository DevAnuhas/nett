/**
 * Reads PDF statements, and nothing else (docs/learned-formats.md §7.1, D-135). A thin adapter: the
 * endpoint is createStatementFilesHandler (packages/server), tested in Node. Every PDF is the
 * person's upload and treated as hostile, so reading runs here, in a function of its own: a file
 * that uses up a worker's CPU or memory can only fail other PDF reads, never the app API or MCP,
 * and only this function's bundle carries PDF.js. No database, no storage, no model.
 *
 * The web, the app API and MCP call it, with a key derived from one of the project's secret keys
 * (statement-files-key.ts). Served at /functions/v1/statement-files.
 */
import { createStatementFilesHandler } from '@nett/server/platform/statement-files-http.ts';
import { statementFilesKey } from '@nett/server/platform/statement-files-key.ts';
import { functionEnv } from '../_shared/env.ts';

const env = functionEnv();
// A caller may present a key derived from any project secret this function holds: the app API and
// MCP derive from their storage key, the web from the project's secret key (statement-files-key.ts).
// Derived once, awaited by the first request (no top-level await in a function module).
const secrets = [...new Set([env.storageKey, env.modelCheckKey].filter((k): k is string => k !== null))];
const keys = Promise.all(secrets.map(async (secret) => statementFilesKey(secret)));
let handler: ((request: Request) => Promise<Response>) | null = null;

Deno.serve(async (request) => {
  handler ??= createStatementFilesHandler({
    keys: await keys,
    onError: (name) => {
      // Never the request or the file: only what failed. The function's one log line.
      // oxlint-disable-next-line no-console -- the one log sink of this function
      console.error('statement-files error', name);
    },
  });
  return handler(request);
});
