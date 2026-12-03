/**
 * Dev fixture scenarios, chosen with the `nett-fixture` cookie (screenshots, /dev/design).
 * Only read when NETT_UI_FIXTURES=1 outside production.
 */
export const FIXTURE_COOKIE = 'nett-fixture';
/** demo: shaped like the production demo workspace (D-034: no setup card; 2 banks, cash, MMF, FD). */
export const FIXTURE_SCENARIOS = ['default', 'empty', 'error', 'demo'] as const;
export type FixtureScenario = (typeof FIXTURE_SCENARIOS)[number];

export function parseScenario(value: string | undefined): FixtureScenario {
  return FIXTURE_SCENARIOS.find((s) => s === value) ?? 'default';
}
