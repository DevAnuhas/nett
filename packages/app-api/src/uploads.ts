/** The base64 files the app sends (statements and receipt photos), decoded and size-checked in one place. */
import { decodeBase64 } from '@nett/mcp/base64.ts';
import { APP_LIMITS } from './limits.ts';

/** The file's bytes; invalid_input when it is not base64, payload_too_large over the decoded limit. */
export function fileBytes(contentBase64: string): Uint8Array {
  return decodeBase64(contentBase64, APP_LIMITS.maxFileBytes);
}
