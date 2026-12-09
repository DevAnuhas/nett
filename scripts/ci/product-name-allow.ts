/* oxlint-disable eslint/no-template-curly-in-string -- entries quote source code, templates included */

/**
 * Lowercase `nett` that stays lowercase although no identifier shape in product-name.ts explains it.
 *
 * Each entry names a file, a piece of text on one line of it that holds the word, and why. It allows
 * the "nett" inside that text, on whichever line of that file the text appears, and nothing else on
 * the line: a line that mixes an identifier with the product name still fails on the name. The bare
 * word as the text matches only a line that holds the word alone. An entry that allows nothing any
 * more fails the check too, so delete it when its line changes or goes.
 */

export interface AllowedLine {
  /** Repo-relative path, as git prints it. */
  readonly path: string;
  /** Text on one line of that file, containing the lowercase "nett" to allow. */
  readonly text: string;
  /** Why this one stays lowercase. */
  readonly reason: string;
}

/**
 * The iPhone Shortcut installs under the name "nett": the site serves it as nett.shortcut, which
 * names it, and "Send a test" runs it by that name (apps/web/src/lib/shortcut/file.ts). Copy that
 * says what to tap, and the sketches of the phone's screen, must match what the phone shows.
 * Renaming the Shortcut "Nett" changes how it is found on phones that already have it: an owner
 * question, and these entries go with that change.
 */
const SHORTCUT_NAME =
  'the Shortcut is installed as "nett" (SHORTCUT_NAME); renaming it is an open owner question';

/**
 * Text inside the signed Shortcut v4. A test pins the committed file to what the generator builds,
 * so it changes only with a rebuilt, re-signed v5 (docs/shortcut.md), and the copy quoting it with it.
 */
const SIGNED_SHORTCUT = 'text inside the signed Shortcut v4; it changes with the next re-signed build';

const SCHEMA = 'the Postgres schema `nett`, in SQL';

export const ALLOWED_LINES: readonly AllowedLine[] = [
  // The subscription's entitlement: its lookup key in RevenueCat and the `entitlement` value of
  // nett.entitlements (docs/billing.md §3). Code uses the constant everywhere else.
  {
    path: 'packages/core/src/billing.ts',
    text: "export const ENTITLEMENT = 'nett';",
    reason: 'the entitlement identifier in RevenueCat and nett.entitlements (docs/billing.md)',
  },
  // The Shortcut's installed name.
  { path: 'apps/web/src/lib/shortcut/file.ts', text: "SHORTCUT_NAME = 'nett'", reason: SHORTCUT_NAME },
  {
    path: 'apps/web/src/lib/shortcut/file.ts',
    text: 'The signed "nett" iPhone Shortcut',
    reason: SHORTCUT_NAME,
  },
  { path: 'apps/web/src/lib/shortcut/file.ts', text: 'the automation runs "nett"', reason: SHORTCUT_NAME },
  { path: 'apps/web/src/lib/shortcut/file.ts', text: 'the shortcut\'s name, "nett")', reason: SHORTCUT_NAME },
  {
    path: 'apps/web/src/lib/shortcut/file.test.ts',
    text: "expect(SHORTCUT_NAME).toBe('nett')",
    reason: SHORTCUT_NAME,
  },
  {
    path: 'apps/web/src/lib/shortcut/connect.test.ts',
    text: 'runs the "nett" shortcut',
    reason: SHORTCUT_NAME,
  },
  { path: 'apps/web/src/lib/shortcut/connect.test.ts', text: "name: 'nett'", reason: SHORTCUT_NAME },
  {
    path: 'apps/web/src/components/shortcut/message-automation.tsx',
    text: "key: 'nett'",
    reason: 'the step key named after the Shortcut: an identifier',
  },
  { path: 'docs/shortcut.md', text: '# The "nett" iPhone Shortcut', reason: SHORTCUT_NAME },
  { path: 'docs/shortcut.md', text: 'names the shortcut "nett"', reason: SHORTCUT_NAME },
  { path: 'docs/shortcut.md', text: 'Shortcut called **nett**', reason: SHORTCUT_NAME },
  { path: 'docs/shortcut.md', text: '→ **nett**', reason: SHORTCUT_NAME },
  { path: 'docs/shortcut.md', text: 'Run Shortcut → nett', reason: SHORTCUT_NAME },
  { path: 'docs/shortcut.md', text: 'Next → nett', reason: SHORTCUT_NAME },
  { path: 'docs/DECISIONS.md', text: 'one signed shortcut, "nett"', reason: SHORTCUT_NAME },
  { path: 'docs/DECISIONS.md', text: 'names the shortcut "nett"', reason: SHORTCUT_NAME },
  { path: 'docs/DECISIONS.md', text: 'Run Shortcut → nett', reason: SHORTCUT_NAME },
  { path: 'docs/DECISIONS.md', text: 'Library → nett', reason: SHORTCUT_NAME },
  { path: 'docs/ARCHITECTURE.md', text: 'the prebuilt "nett" Shortcut', reason: SHORTCUT_NAME },
  { path: 'scripts/shortcut/generate.ts', text: 'Builds the "nett" iPhone Shortcut', reason: SHORTCUT_NAME },
  { path: 'scripts/shortcut/workflow.ts', text: 'The "nett" iPhone Shortcut', reason: SHORTCUT_NAME },
  {
    path: 'packages/server/test/unit/shortcut/workflow.test.ts',
    text: `The "nett" Shortcut's workflow`,
    reason: SHORTCUT_NAME,
  },

  // Text inside the signed Shortcut, and copy that quotes it word for word.
  { path: 'scripts/shortcut/workflow.ts', text: 'Paste your nett device token', reason: SIGNED_SHORTCUT },
  {
    path: 'scripts/shortcut/workflow.ts',
    text: '`nett v${inputs.version}: sends bank alerts to nett. It stops on one-time codes and only sends texts that look like a bank alert; nett keeps only real alerts.`',
    reason: SIGNED_SHORTCUT,
  },
  {
    path: 'apps/web/src/components/shortcut/add-shortcut.tsx',
    text: '("Paste your nett device token")',
    reason: SIGNED_SHORTCUT,
  },
  { path: 'docs/shortcut.md', text: '"Paste your nett device token"', reason: SIGNED_SHORTCUT },
  {
    path: 'scripts/shortcut/workflow.ts',
    text: '("nett" in the first group)',
    reason: 'the step UUIDs start 6E657474, the ASCII bytes of lowercase "nett"',
  },

  // The Postgres schema, in SQL and in the headers that select it.
  { path: 'packages/server/test/db/rls/probes.ts', text: "= 'nett'", reason: SCHEMA },
  { path: 'packages/server/test/db/rls/probes.ts', text: '`nett.${', reason: SCHEMA },
  { path: 'packages/server/test/db/rls/probes.ts', text: "'nett.' || t", reason: SCHEMA },
  { path: 'packages/server/test/db/rls/probes.ts', text: "'nett', 'usage'", reason: SCHEMA },
  { path: 'packages/server/test/db/ai/schema.test.ts', text: '`nett.${', reason: SCHEMA },
  { path: 'packages/server/test/db/workspace/reset.test.ts', text: "= 'nett'", reason: SCHEMA },
  { path: 'packages/server/test/db/workspace/reset.test.ts', text: 'from nett."${', reason: SCHEMA },
  { path: 'packages/server/test/db/account/account-kit.ts', text: "s.nspname = 'nett'", reason: SCHEMA },
  { path: 'packages/server/test/db/account/account-kit.ts', text: '`nett."${', reason: SCHEMA },
  { path: 'packages/server/test/db/planning/fixtures.ts', text: '`nett.${table}`', reason: SCHEMA },
  {
    path: 'packages/server/test/db/workspace/start-over-counts.test.ts',
    text: 'from nett.${table}',
    reason: SCHEMA,
  },
  {
    path: 'packages/server/test/db/platform/auth-email-sends.test.ts',
    text: "schemaname = 'nett'",
    reason: SCHEMA,
  },
  {
    path: 'packages/server/test/db/platform/storage-sweep.test.ts',
    text: "schemaname = 'nett'",
    reason: SCHEMA,
  },
  {
    path: 'e2e/journeys/j08-isolation.spec.ts',
    text: "'accept-profile': 'nett'",
    reason: 'the Data API header that selects the Postgres schema `nett`',
  },
  {
    path: 'packages/server/src/engine/places.ts',
    text: '`nett.${purpose}:${placeId}`',
    reason: 'an advisory lock key that tests look for in pg_locks',
  },

  // Names a protocol or another tool keeps as identifiers.
  {
    path: 'packages/mcp/src/server.ts',
    text: "name: 'nett'",
    reason: 'the MCP serverInfo name, an identifier; its title beside it is "Nett"',
  },
  {
    path: 'packages/mcp/test/db/http.test.ts',
    text: "serverInfo: { name: 'nett' }",
    reason: 'the MCP serverInfo name, an identifier',
  },
  {
    path: 'apps/site/content/mcp-tools.json',
    text: '"name": "nett"',
    reason: 'the MCP serverInfo name, generated from packages/mcp; its title beside it is "Nett"',
  },
  {
    path: 'apps/site/src/components/mcp/guide-connect.tsx',
    text: '--transport http nett ${MCP_URL}',
    reason: 'the server name an MCP client registers, an identifier the reader types',
  },
  {
    path: 'apps/web/src/components/settings/create-agent-token.tsx',
    text: '--transport http nett ',
    reason: 'the server name in `claude mcp add`: the key the agent stores it under, an identifier',
  },
  {
    path: 'supabase/config.jsonc',
    text: '"project_id": "nett"',
    reason: 'the local Supabase project id, an identifier',
  },
  {
    path: 'packages/core/test/scripts/email-config.test.ts',
    text: "senderEmail: 'nett'",
    reason: 'a sender address with no @, refused on purpose',
  },
];
