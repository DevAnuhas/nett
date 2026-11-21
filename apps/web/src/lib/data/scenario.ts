/**
 * Dev fixture scenarios, chosen with the `nett-fixture` cookie (screenshots, /dev/design).
 * Only read when NETT_UI_FIXTURES=1 outside production.
 */
export const FIXTURE_COOKIE = 'nett-fixture';
export const FIXTURE_SCENARIOS = ['default', 'empty', 'error'] as const;
export type FixtureScenario = (typeof FIXTURE_SCENARIOS)[number];

export function parseScenario(value: string | undefined): FixtureScenario {
  return FIXTURE_SCENARIOS.find((s) => s === value) ?? 'default';
}
