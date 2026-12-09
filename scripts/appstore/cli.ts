/**
 * The App Store Connect client the release scripts share, built from the environment:
 * `ASC_KEY_ID`, `ASC_ISSUER_ID` and `ASC_KEY_PATH` (the `.p8` file's path; CI writes it from the
 * environment secret into the runner's temp folder, a Mac keeps it in a private file outside the repository, mode 600).
 * The key itself never travels through an environment variable here, and is never printed.
 */
// oxlint-disable-next-line import/no-nodejs-modules -- a CLI on the Mac or a CI runner reads the key file
import { readFile } from 'node:fs/promises';
import { ascToken } from './asc-token.ts';
import { createAscClient } from './asc-client.ts';
import type { AscClient } from './asc-client.ts';

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`Set ${name} (see docs/appstore/README.md)`);
  }
  return value.trim();
}

export async function ascClientFromEnv(): Promise<AscClient> {
  const keyId = required('ASC_KEY_ID');
  const issuerId = required('ASC_ISSUER_ID');
  const privateKeyPem = await readFile(required('ASC_KEY_PATH'), 'utf8');
  return createAscClient({
    token: async () => ascToken({ keyId, issuerId, privateKeyPem, now: new Date() }),
    fetch: globalThis.fetch,
  });
}
