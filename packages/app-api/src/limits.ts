import { RESETS_PER_HOUR } from '@nett/server/workspace.ts';

/** Every limit of the app API in one place (docs/ios/ARCHITECTURE.md §4.1, §4.2). */
export const APP_LIMITS = {
  /** POST /v1/imports and /v1/receipts: base64 files inside JSON. */
  maxFileBodyBytes: 7_500_000,
  /** Every other request body. */
  maxJsonBodyBytes: 64 * 1024,
  /** Decoded file size (as MCP). */
  maxFileBytes: 5_250_000,
  /** Per user, per clock minute. */
  requestsPerMinute: 120,
  writesPerMinute: 20,
  /**
   * Start over (POST /v1/workspace/reset), per user in the last hour, the web's resets included.
   * The use-case enforces it for every caller (workspace.resetWorkspace); listed here as the
   * contract's limit.
   */
  resetsPerHour: RESETS_PER_HOUR,
} as const;

/** Limits of query parameters and path values. */
export const QUERY_LIMITS = {
  homeQueueDefault: 6,
  homeQueueMax: 20,
  questionsDefault: 50,
  questionsMax: 200,
  /** Recent transactions on GET /v1/accounts/:id. */
  accountRecent: 20,
  /** GET /v1/imports accepts up to 100 (the contract); imports.getImportStatus returns at most 50 today. */
  importsDefault: 20,
  importsMax: 100,
  auditDefault: 50,
  auditMax: 200,
  maxQueryChars: 2000,
  /**
   * A bank's SMS sender as typed: POST /v1/sms-senders and the DELETE path. Its one form is at most
   * 32 characters (formats/senders.ts); this leaves room for the spaces and dashes a person types.
   */
  smsSenderMaxChars: 64,
} as const;
