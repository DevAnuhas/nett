/**
 * What the parity suite needs to know about a host that serves Nett's MCP endpoint
 * (docs/mcp-server.md §4). Every host is driven with the same users, tokens, cases and expected
 * audit rows; only what is listed here may differ between hosts, and each difference is a case of
 * its own, never a relaxed expectation.
 */
import { MAX_REQUEST_BYTES, createNettMcpHandler } from '../../src/server.ts';
import type { NettMcpOptions } from '../../src/server.ts';

export type McpHandler = (req: Request) => Promise<Response>;

export interface McpHost {
  /** Names the host in test titles. */
  readonly name: string;
  /** The public URL of the MCP endpoint on this host: the protected resource. */
  readonly resource: string;
  /** Every path the host serves the RFC 9728 document at. */
  readonly metadataPaths: readonly string[];
  /** The host's request handler, built from the options createNettMcpHandler takes. */
  readonly handler: (options: NettMcpOptions) => McpHandler;
  /** The largest request body the host takes, in bytes. */
  readonly requestCeilingBytes: number;
  /**
   * What the 96 KiB preview limit counts: the bytes the client sent, or the host's re-serialised
   * JSON (a host whose web framework parses the body before Nett sees it).
   */
  readonly previewLimitCounts: 'bytes sent' | 're-serialised JSON';
  /**
   * CORS headers a preflight answer carries besides packages/mcp's (a host whose framework answers
   * preflight requests itself may add its own).
   */
  readonly preflightExtras: Readonly<Record<string, string>>;
}

/** The Supabase Edge Function `mcp`: createNettMcpHandler as Deno.serve gets it. */
export const SUPABASE_FUNCTION: McpHost = {
  name: 'the Supabase function',
  resource: 'https://project.supabase.test/functions/v1/mcp',
  metadataPaths: ['/functions/v1/mcp/.well-known/oauth-protected-resource'],
  handler: createNettMcpHandler,
  requestCeilingBytes: MAX_REQUEST_BYTES,
  previewLimitCounts: 'bytes sent',
  preflightExtras: {},
};
