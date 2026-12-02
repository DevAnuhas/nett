/** Base64 file payloads from agents (Web APIs only: atob exists in Node and Deno). */
import { NettError } from '@nett/server/errors.ts';

const DATA_URL_PREFIX = /^data:[\w.+-]+\/[\w.+-]+(?:;[\w-]+=[\w.-]+)*;base64,/iu;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u;

/**
 * Decodes standard or URL-safe base64, tolerating whitespace, missing padding and a data: URL
 * prefix (agents send all of these). Rejects anything else, empty files and files over maxBytes.
 */
export function decodeBase64(input: string, maxBytes: number): Uint8Array {
  let text = input.trim().replace(DATA_URL_PREFIX, '').replaceAll(/\s+/gu, '');
  text = text.replaceAll('-', '+').replaceAll('_', '/');
  const unpadded = text.replace(/[=]+$/u, '');
  if (unpadded.length % 4 === 1 || !BASE64.test(text)) {
    throw new NettError('invalid_input', 'the file is not valid base64');
  }
  const padded = unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
  const binary = atob(padded);
  if (binary.length === 0) throw new NettError('invalid_input', 'the file is empty');
  if (binary.length > maxBytes) {
    throw new NettError('invalid_input', `the file is larger than ${Math.floor(maxBytes / 1_000_000)} MB`);
  }
  return Uint8Array.from(binary, (ch) => ch.codePointAt(0) ?? 0);
}
