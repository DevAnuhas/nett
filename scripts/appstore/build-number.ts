/**
 * Prints the next build number for Nett: one more than the highest App Store Connect has seen
 * (docs/appstore/README.md). The release workflow passes it to xcodebuild as
 * CURRENT_PROJECT_VERSION, so the app and both extensions share it. Reads only.
 */
import { ascClientFromEnv } from './cli.ts';
import { NETT_STORE } from './config.ts';
import { nextBuildNumber, readAppId, readBuildVersions } from './read-state.ts';

async function main(): Promise<void> {
  const client = await ascClientFromEnv();
  const bundleId = NETT_STORE.bundleIds[0]?.identifier ?? '';
  const appId = await readAppId(client, bundleId);
  if (appId === null) throw new Error(`No App Store Connect app with bundle id ${bundleId} yet`);
  process.stdout.write(`${nextBuildNumber(await readBuildVersions(client, appId))}\n`);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main();
}
