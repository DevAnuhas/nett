/**
 * Puts Nett's App Store Connect setup in place (docs/appstore/README.md): bundle ids and their
 * capabilities, the subscription group and product, Sri Lanka-only availability for it, the internal
 * TestFlight group. Dry run by default; `--apply` makes the requests, reads again and repeats until
 * nothing is left (at most a few rounds). What it cannot do (the app record, the price and free
 * trial, the app's availability, age rating, App Privacy) it lists for a person to do on the website.
 *
 *   ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=<private folder>/asc.p8 bun scripts/appstore/setup.ts [--apply]
 */
import { ascClientFromEnv } from './cli.ts';
import { NETT_STORE } from './config.ts';
import { planSetup } from './plan.ts';
import type { SetupPlan } from './plan.ts';
import { readStoreState } from './read-state.ts';

const MAX_ROUNDS = 5;

const BY_HAND = [
  'Price: Monetization → Subscriptions → Nett monthly → Subscription Prices (the owner picks it).',
  'Free trial: same screen → Set up Introductory Offer → Free, 2 weeks, all territories it is sold in.',
  'App availability: Pricing and Availability → Sri Lanka only.',
  'Age rating, App Privacy, review screenshot: see docs/appstore/listing.md.',
];

function print(plan: SetupPlan): void {
  const lines = [
    ...plan.requests.map((r) => `  + ${r.summary}`),
    ...plan.differs.map((d) => `  ~ differs, left alone: ${d}`),
    ...plan.blocked.map((b) => `  ! waiting: ${b}`),
  ];
  process.stdout.write(`${lines.length === 0 ? '  nothing to do' : lines.join('\n')}\n`);
}

async function main(args: string[]): Promise<void> {
  const apply = args.includes('--apply');
  const client = await ascClientFromEnv();
  for (let round = 1; round <= MAX_ROUNDS; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each round reads what the previous one made
    const plan = planSetup(NETT_STORE, await readStoreState(client, NETT_STORE));
    process.stdout.write(`${apply ? `Round ${round}` : 'Dry run'}:\n`);
    print(plan);
    if (!apply || plan.requests.length === 0) break;
    for (const request of plan.requests) {
      // oxlint-disable-next-line no-await-in-loop -- one write at a time, so a failure stops cleanly
      await client.post(request.path, request.body);
      process.stdout.write(`  done: ${request.summary}\n`);
    }
  }
  process.stdout.write(
    `\nBy hand on App Store Connect's website:\n${BY_HAND.map((line) => `  - ${line}`).join('\n')}\n`,
  );
}

if (import.meta.main) {
  // oxlint-disable-next-line node/no-top-level-await -- a CLI entrypoint, never loaded with require()
  await main(process.argv.slice(2));
}
