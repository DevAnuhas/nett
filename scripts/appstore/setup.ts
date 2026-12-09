/**
 * Puts Nett's App Store Connect setup in place (docs/appstore/README.md): bundle ids and their
 * capabilities, the subscription group and product, Sri Lanka-only availability for it, the internal
 * TestFlight group. Dry run by default; `--apply` makes the requests, reads again and repeats until
 * nothing is left, and fails if something is still left after a few rounds. What it cannot do (the
 * app record, the price and free trial, the app's availability, age rating, App Privacy) it lists
 * for a person to do on the website.
 *
 *   ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=<private folder>/asc.p8 bun scripts/appstore/setup.ts [--apply]
 */
import type { AscClient } from './asc-client.ts';
import { ascClientFromEnv } from './cli.ts';
import { NETT_STORE } from './config.ts';
import type { WantedStore } from './config.ts';
import { planSetup } from './plan.ts';
import type { SetupPlan } from './plan.ts';
import { readStoreState } from './read-state.ts';

export const MAX_ROUNDS = 5;

export const BY_HAND = [
  'Price: Monetization → Subscriptions → Nett monthly → Subscription Prices (the owner picks it).',
  'Free trial: same screen → Set up Introductory Offer → Free, 2 weeks, every territory it is sold in.',
  'Billing Grace Period: Subscriptions → Billing Grace Period → on (docs/billing.md §4).',
  'App availability: Pricing and Availability → Sri Lanka only.',
  'Age rating, App Privacy, review screenshot: see docs/appstore/listing.md.',
];

function describe(plan: SetupPlan): string {
  const lines = [
    ...plan.requests.map((r) => `  + ${r.summary}`),
    ...plan.differs.map((d) => `  ~ differs, left alone: ${d}`),
    ...plan.blocked.map((b) => `  ! waiting: ${b}`),
  ];
  return lines.length === 0 ? '  nothing to do' : lines.join('\n');
}

/**
 * Plans (and with `apply`, makes) the setup, round by round. Returns the last plan read. Throws when
 * requests are still left after `maxRounds`, so a setup that does not settle never looks done.
 */
export async function runSetup(
  client: AscClient,
  options: { apply: boolean; write: (text: string) => void; wanted?: WantedStore; maxRounds?: number },
): Promise<SetupPlan> {
  const wanted = options.wanted ?? NETT_STORE;
  const maxRounds = options.maxRounds ?? MAX_ROUNDS;
  for (let round = 1; ; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each round reads what the previous one made
    const plan = planSetup(wanted, await readStoreState(client, wanted));
    options.write(`${options.apply ? `Round ${round}` : 'Dry run'}:\n${describe(plan)}\n`);
    if (!options.apply || plan.requests.length === 0) return plan;
    if (round > maxRounds) {
      throw new Error(
        `App Store Connect setup did not settle after ${maxRounds} rounds; requests are still left`,
      );
    }
    for (const request of plan.requests) {
      // oxlint-disable-next-line no-await-in-loop -- one write at a time, so a failure stops cleanly
      await client.post(request.path, request.body);
      options.write(`  done: ${request.summary}\n`);
    }
  }
}

function write(text: string): void {
  process.stdout.write(text);
}

async function main(args: string[]): Promise<void> {
  await runSetup(await ascClientFromEnv(), { apply: args.includes('--apply'), write });
  write(`\nBy hand on App Store Connect's website:\n${BY_HAND.map((line) => `  - ${line}`).join('\n')}\n`);
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main(process.argv.slice(2));
}
