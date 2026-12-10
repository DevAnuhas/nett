/**
 * Reads PDF statements, and nothing else (docs/learned-formats.md §7.1, D-135). A thin adapter: the
 * endpoint is createStatementFilesHandler (packages/server), tested in Node, built from this
 * function's environment by handler.ts. Every PDF is the person's upload and treated as hostile,
 * so reading runs here, in a function of its own: a file that uses up a worker's CPU or memory can
 * only fail other PDF reads, never the web, the app API or MCP, and only this function's bundle
 * carries PDF.js. No database, no storage, no model.
 *
 * The web, the app API and MCP call it, with a key derived from one of the project's secret keys
 * (statement-files-key.ts). Served at /functions/v1/statement-files.
 */
import { createStatementFilesHandler } from '@nett/server/platform/statement-files-http.ts';
import { statementFilesKey } from '@nett/server/platform/statement-files-key.ts';
import { functionEnv } from '../_shared/env.ts';
import { statementFilesFunction } from './handler.ts';

const parts = { handler: createStatementFilesHandler, key: statementFilesKey };

Deno.serve(
  statementFilesFunction(functionEnv(), parts, (name) => {
    // Never the request or the file: only what failed. The function's one log line.
    // oxlint-disable-next-line no-console -- the one log sink of this function
    console.error('statement-files error', name);
  }),
);
