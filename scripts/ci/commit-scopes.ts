/**
 * The one list of commit types and scopes. A PR title, and so the squash commit it becomes on main,
 * reads `type(scope): description` with one type and one scope from here (scripts/ci/pr-title.ts
 * checks it; docs/workflows/pull-requests.md explains it and links here instead of copying).
 *
 * To add a scope, add one line below. Keep names lowercase, one word or kebab-case.
 */

export const COMMIT_TYPES = [
  'feat', // something an owner, agent or device can now do
  'fix', // something that was wrong now works
  'perf', // faster or lighter, same behaviour
  'refactor', // same behaviour, better code
  'test', // tests only
  'docs', // docs only
  'build', // bundling, packaging, build config
  'ci', // CI workflows and their scripts
  'chore', // upkeep with no behaviour change: formatting, renames, tidy-ups
  'revert', // undoes an earlier change; say which in the body
] as const;

export const COMMIT_SCOPES = [
  // Domain (packages/core and the server use-cases over it)
  'money', // Money, parsing, formatting, FX, splitting
  'ledger', // double entry, balances, line clear state
  'parsers', // bank SMS and statement plug-ins, merchant normaliser
  'reconcile', // statement matching and holds
  'rules', // rules learnt from answers
  'questions', // questions and question groups
  'planning', // payday, cycles, Safe to spend, goals, holdings
  'institutions', // the bank and wallet registry and its logos
  'core', // packages/core across several of the above
  'engine', // the engine use-cases together
  'import', // statement import
  'ingest', // SMS ingest: endpoint and use-case
  'server', // packages/server across several areas
  'db', // migrations, RLS, roles
  'auth', // sign-in: email codes, links, passkeys, sessions
  'devices', // device tokens and their setup
  'workspace', // the owner's workspace as a whole: bootstrap, reset
  'mcp', // MCP tools and server
  // Web app (apps/web)
  'web', // routes, server actions, PWA, anything not a single screen
  'ui', // design system, tokens, shared components
  'onboarding',
  'home',
  'timeline',
  'settings',
  'shortcut', // the iPhone Shortcut and its serving
  'oauth', // the OAuth server and consent screen
  'push', // web push notifications
  // Tooling and delivery
  'e2e', // Playwright journeys
  'ci', // GitHub workflows and CI scripts
  'deploy', // production deploys and their scripts
  'scripts', // other scripts/
  'demo', // the demo workspace and its seed
  // Native app (owned by the native thread)
  'ios', // apps/ios as a whole
  'nettkit', // the shared Swift package
  'app-api', // the versioned API the iPhone app calls
  'aasa', // the Apple app site association
  // Repository, docs and process
  'deps', // dependency updates
  'repo', // root config and repository settings
  'decisions', // docs/DECISIONS.md entries
  'workflows', // contributor workflow docs, PR template, PR-title check
] as const;
