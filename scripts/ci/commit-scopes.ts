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
  // Domain: packages/core and the server use-cases over it
  'money', // packages/core/src/money.ts: Money, parsing, formatting, FX, splitting
  'ledger', // packages/core/src/ledger: double entry, balances, invariants
  'parsers', // packages/core/src/parsers: bank SMS and statement plug-ins, OTP filter, merchant normaliser
  'reconcile', // packages/core/src/reconcile: statement and SMS planners, settlement
  'rules', // packages/core/src/rules: rules learnt from answers
  'questions', // questions and question groups, core to web
  'planning', // payday cycles, savings, caps, Safe to spend, goals, holdings
  'institutions', // the bank and wallet registry and its logos
  'scenarios', // synthetic bank scenarios and their generator
  'engine', // packages/server/src/engine and the thin use-cases over it
  'import', // statement import
  'ingest', // SMS ingest: endpoint, use-case, edge function
  'accounts', // places, balances, routing aliases
  'server', // packages/server across several areas
  'db', // supabase/migrations, RLS, roles, db.ts
  'auth', // sign-in (email codes and links, passkeys, Apple and Google, sessions) and the OAuth server
  'billing', // the subscription: entitlements, the RevenueCat webhook, the paywall's server side
  'devices', // device tokens and their setup
  'push', // the notification outbox and web push
  'workspace', // the owner's workspace as a whole: bootstrap, reset, Track from
  'demo', // the demo workspace and its seed
  'mcp', // packages/mcp, apps/mcp and the mcp edge function
  // Web app: apps/web
  'web', // app shell, proxy, env, service worker, data layer, changes across screens
  'ui', // design system, tokens, shared components
  'home',
  'timeline',
  'onboarding',
  'settings',
  'shortcut', // the iPhone Shortcut: guide, signing, serving
  'screenshots', // docs/screenshots and the screenshot script
  // Native app (owned by the native thread)
  'ios', // apps/ios outside NettKit, docs/ios
  'nettkit', // apps/ios/NettKit
  'app-api', // the versioned API the iPhone app calls
  'aasa', // the Apple app site association
  'appstore', // App Store Connect records, store metadata, TestFlight and release signing
  'site', // apps/site: the nettsavings.com website, blog and MCP docs
  'news', // news email: consent, the news function, welcome and tips, Resend
  // Tooling, delivery, repository and process
  'e2e', // Playwright journeys and the post-deploy run
  'github', // .github workflows (except production e2e) and .githooks
  'deploy', // production deploy and bundling scripts
  'scripts', // other scripts/
  'deps', // dependency updates
  'repo', // root config, and changes that truly span the repo
  'decisions', // docs/DECISIONS.md records
  'workflows', // contributor workflow docs, PR template, PR-title check
] as const;
