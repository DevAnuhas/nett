# Decisions log

Engineering and design calls, newest last. Each: what, why, what it costs. Change a decision by adding a new entry that supersedes it.

## D-001 Supabase in Mumbai (ap-south-1)

Closest Supabase region to Sri Lanka (~30–60 ms vs ~150 ms for Sydney). The owner created project `qvyiwmqswyertmqhqugc` there and deleted an empty Sydney project. Vercel functions pinned to `bom1` next to it.

## D-002 Tables in a private `nett` schema; all access through `withUser`

Supabase exposes `public` through PostgREST to anyone holding a user JWT. Keeping tables out of exposed schemas means the only path to data is Nett's server code, so DB-level rules (immutable statement rows, append-only originals) cannot be sidestepped through the REST API. Server code runs every request in a transaction with `set local role authenticated` + `request.jwt.claims`, so RLS applies identically to web sessions, device tokens, agent tokens, OAuth clients and cron jobs. Cost: no supabase-js table queries from the browser (we don't want them anyway); realtime on these tables is not used (polling where needed).

## D-003 Composite (owner_id, id) foreign keys

Postgres FK checks bypass RLS. A plain FK would let user B insert a ledger line pointing at user A's account and corrupt A's balance. Composite FKs make cross-owner references impossible at the schema level. Verified in the smoke test.

## D-004 Double-entry invariants enforced by deferred constraint triggers

"Lines sum to zero per currency" and "≥ 2 lines" are checked at commit, so use-cases can write lines in any order. Statement-backed lines are immutable by trigger. These guards bind the `authenticated` role only, so account-deletion cascades and admin maintenance (as `postgres`) still work.

## D-005 Line clear state + checkpoints instead of "balance from checkpoint"

Every bank/card line is `pending`, `cleared` (by a statement row) or `opening` (folded into the first statement's opening). Current balance is the plain sum of lines (the brief's invariant). The reconciliation check is "Σ cleared+opening lines = statement closing", which also makes pending SMS estimates that post after the period end roll forward naturally. The first import creates an opening-balance plug that absorbs pre-period estimates without deleting their spending history.

## D-006 Estimate states: added `void`

The brief lists `estimated | confirmed | needs_review`. Cancelled authorisations and never-posted estimates need a fourth state that keeps history but leaves balances. `void` requires a `void_reason`; statement-backed transactions can never be voided.

## D-007 Clearing places for unknowns

`in_transit`, `unassigned_payment`, `unidentified`, `fx_clearing` and the `uncategorised` category keep every transaction balanced while a question is open. A clearing place with a non-zero balance is a to-do list, not a fudge: each open line has a question.

## D-008 Matching window and tolerances

Statement row matches an estimate on the same place with the same signed amount when `txnDate ∈ [P−1, P+6]` (brief) or the effective date falls in that window. FX estimates match within ±5 % plus merchant similarity, and the statement amount replaces the estimate. Own transfers pair within ±3 days. Default FX rate 346 LKR/USD (observed effective rate incl. card markup), replaced by rates learned from statements.

## D-009 Server use-cases run in Node and Deno from one source

`packages/*` are plain TypeScript with `.ts` import extensions and no `node:*` imports, consumed by Next.js (`transpilePackages`) and by Edge Functions (deno.json import map, deployed with `--use-api` so imports outside `supabase/` bundle). One implementation of every use-case; the brief's Edge Functions for ingest and MCP are kept.

## D-010 postgres.js (direct SQL) over supabase-js for data

Needed for D-002 (role + claims per transaction), gives real multi-statement transactions for imports, and runs in both runtimes. supabase-js is still used for Auth (sessions, passkeys, OAuth consent) and Storage.

## D-011 Toolchain: bun, TypeScript 7, oxlint, oxfmt (owner request + CI rules)

- **bun** for install and scripts (workspaces, isolated installs). pnpm removed.
- **Typecheck**: `bun check` is the default (`bun run typecheck`, ~0.2 s for packages after typegen). TypeScript 7.0.2 (`bun run typecheck:tsc`, ~0.7 s) is kept as the cross-check and is what editors and oxlint's type-aware rules use. Measured on the initial repo; both report the same errors.
- **Next.js build skips its own type check** only if it cannot run on TS 7 (to be measured when the app builds); type safety is owned by the typecheck job either way.
- **Edge functions** are checked with `deno check` (runtime truth); `deno types` output is generated, not committed.

## D-012 Lint: every oxlint category on; exceptions with reasons

All categories (correctness, suspicious, perf, pedantic, style, restriction) and plugins (typescript, unicorn, oxc, import, react, react-perf, jsx-a11y, nextjs, vitest, promise, node) are on, type-aware. Turned off or tuned, and why:

- Mutually exclusive pairs: `import/no-named-export` vs `no-default-export`/`prefer-default-export`; `promise-function-async` vs `require-await` (kept `promise-function-async`: it prevents functions that sometimes throw synchronously and sometimes reject, which matters in server code; `require-await` only flags a needless `async`); `consistent-type-specifier-style` vs `no-duplicate-imports` (tuned with `allowSeparateTypeImports`).
- Bans on modern syntax meant for old runtimes: `oxc/no-async-await`, `no-optional-chaining`, `no-rest-spread-properties`.
- Conventions that fight the domain: `no-magic-numbers` (money and date code is full of documented constants), `unicorn/no-null` (DB and contracts use `null` deliberately), `no-ternary`, `no-undefined`, `id-length`, `func-style`, `sort-keys`/`sort-imports`/`one-var` (ordering is logical, formatting is oxfmt's job), comment-style rules, `no-continue`, `max-statements`.
- Weaker-than-ours assertions: `vitest/prefer-to-be-truthy`/`falsy` (`toBe(true)` is exact), `vitest/no-hooks` (per-file cleanup hooks are mandatory under `isolate: false`).
- Noise without signal here: `prefer-readonly-parameter-types`, `explicit-member-accessibility`, `explicit-function-return-type` (module boundaries are still typed via `explicit-module-boundary-types` outside the web app), react `jsx-no-literals`/`jsx-max-depth`/`forbid-component-props`/`only-export-components` (Next exports metadata from pages), vitest padding/style rules.
- Tuned: `curly` multi-line, `max-params` 4, `max-lines` 600, `max-lines-per-function` 150, `new-cap` without `capIsNew` (font loaders, zod), `no-process-env` allowed only in tests, scripts, configs and the single `apps/web/src/env.ts`.

## D-013 Tests: `isolate: false`, random order, per-file cleanup

Vitest projects share modules across files and shuffle files and tests. Each DB test file creates its own users and deletes them in `afterAll`; nothing truncates tables. See AGENTS.md.

## D-014 Web push via VAPID from Next.js (Node `web-push`)

Instant push needs a reliable library; `web-push` on Node is battle-tested and Deno compatibility is uncertain. Use-cases write an outbox row; a Next.js route dispatches. pg_net triggers dispatch for urgent rows; pg_cron sweeps every 5 minutes.

## D-015 MCP auth: Supabase OAuth 2.1 server + Nett PATs

Supabase Auth's OAuth 2.1 server (beta, free) handles dynamic client registration and PKCE for third-party agents; Nett hosts the consent page and stores a per-client scope grant (`oauth_grants`), because Supabase OAuth scopes are identity scopes, not Nett permissions. Headless agents use Nett personal access tokens (sha256-stored, read or read+write, revocable, last used). Read-scoped calls run in read-only transactions.

## D-016 Passkeys: Supabase native (experimental)

Supabase Auth ships passkeys (beta since May 2026; supabase-js ≥ 2.120: on by default; the old `auth.experimental.passkey` flag is deprecated). Users sign in by magic link first, then register a passkey in Settings; afterwards "Sign in with passkey" works without email. RP ID = the production host. Risk: experimental API; isolated behind one module in the web app.

## D-017 Email: Supabase default mailer for now

The default mailer only delivers to members of the owner's Supabase org (~2/hour). Enough for the owner and for tests (which create sessions via the admin API). Other users need custom SMTP (open item for the owner).

## D-018 MMF prices: manual or set by the user's agent

No free API publishes Sri Lankan unit-trust prices. Prices come from the user (Plan screen) or their agent (`set_plan holding_price`, source `agent`), which can fetch them from the fund's site. Stale after 7 days → flagged.

## D-019 CI shape (greenfield adaptation of the CI rules)

No run history exists to audit yet, so budgets are designed in from day one and measured on the first real runs. Jobs run in parallel: format+lint, typecheck, unit tests, DB tests (Postgres-only service container), build. Selection (`--affected`) is deferred while the full suite fits the 2-minute budget; full suite on every PR. Items needing the owner's accounts or plan (Blacksmith runners, merge queue/rulesets) are listed for the owner with costs instead of being assumed.

## D-020 Production domain `nett-ledger.vercel.app`

`nett.vercel.app` belongs to another Vercel team. The passkey RP ID is bound to the production host and cannot change after users enrol, so the domain is fixed before launch. A custom domain can be added later only together with a passkey re-enrolment plan.

## D-021 Runtime DB role `nett_app`, not `postgres`

The web app and edge functions connect as a dedicated login role whose only powers are `SET ROLE authenticated` (membership) and EXECUTE on the security-definer token/job functions. It owns nothing and has no table privileges of its own, so a leaked runtime DB URL still cannot read past RLS. Migrations are pushed by the Supabase CLI's temporary login role (no long-lived `postgres` password is stored anywhere). The role is created by a migration without a password; LOGIN + password are set once through the Management API and stored only in Vercel env / Supabase secrets.

## D-022 shadcn for primitives (owner decision)

The web UI uses shadcn/ui (style `radix-nova`, Radix via the unified `radix-ui` package, `vaul` for the phone bottom sheet, `sonner` for toasts, `cmdk` for search lists) as its primitive layer, instead of hand-built primitives. Why: Radix gives tested focus management, scroll locking, portals and keyboard behaviour for dialogs, sheets, menus, selects and comboboxes; the owner prefers one well-known component vocabulary.

Scope of the lint exception (supersedes D-012's strict-everywhere rule for this folder only): `apps/web/src/components/ui/**` holds shadcn-generated source and turns off exactly the rules shadcn's style trips on every component:

- `react/jsx-props-no-spreading` (every primitive forwards `{...props}`)
- `react/no-multi-comp` (each file exports a family: `Dialog`, `DialogContent`, …)
- `import/no-namespace` (`import * as React`)
- `import/consistent-type-specifier-style` (inline `type` specifiers)
- `jsx-a11y/prefer-tag-over-role` (`role="group"`/`"list"` on layout divs)
- `typescript/no-unsafe-type-assertion` (CSS custom properties cast to `React.CSSProperties`)

Incidental findings in generated files (`eqeqeq`, nullish coalescing, strict booleans, inline style objects, constructed context values, array index keys) were fixed in the code, not exempted. Everything outside `components/ui/**`, including Nett's wrappers in `components/nett/**`, passes the full lint.

No default shadcn look: its CSS variables (`--background`, `--primary`, `--destructive`, …) are defined in `apps/web/src/styles/tokens.css` on top of the Nett palette (single source; `destructive` is Nett's careful ochre, not red), Tailwind's type scale is set to Nett's sizes, focus rings are solid 2 px with offset (shadcn's `ring/50` fails non-text contrast), and button sizes keep 44 px touch targets. `next-themes` is not used; Nett's inline theme script owns `data-theme`. Cost: future `shadcn add` output must be reviewed against these customisations; `vaul` is in maintenance mode upstream (watch for iOS regressions).

## D-023 The iOS Shortcut filters OTPs with a pattern, not "contains OTP"

`docs/bank-formats.md` says the Shortcut should stop on any text containing "OTP". Every Sampath debit SMS ends with "Get protected -Do not Share OTP", so that rule would silently drop **all** Sampath alerts. The Shortcut instead uses a _Match Text_ regex equivalent to the server's `isOtp` (one-time-password phrasings and "OTP" followed by a code), and the server keeps `isOtp` with its narrow Sampath-footer exception as the backstop: an OTP that slips past the phone is still dropped before storage. The Settings → Shortcut guide shows the exact pattern.

## D-024 ComBank statement period = first to last transaction date

ComBank CSV exports carry opening/closing balances but no period. The period is taken from the first and last transaction dates, so "Verified to the cent up to <date>" names the last posted day in the file, and the never-posted window (§5.2 step 11) runs to that date. Sampath XLSX files print their period and use it.

## D-025 Only a payee alias settles a person's balance automatically

The first spec let an incoming SMS credit settle "the person who owes exactly this amount". With two people owing the same amount (Ama and Nimal, Rs 1,000.00 each in the December scenario), that silently books the money to the wrong person, and nothing downstream would catch it. Now: a statement credit whose description matches a person's `payee_pattern` alias settles that person; every other credit asks, with the exact-amount person offered as the best guess. One tap instead of a silent error.

## D-026 Lint override for Playwright journeys

`e2e/**` are Playwright tests, not vitest: `vitest/consistent-test-filename` and `react-hooks/rules-of-hooks` (Playwright fixtures call `use`) misfire, Playwright's fixture signature needs an empty `{}` pattern, and journeys are sequential user steps by design (`no-await-in-loop`, `no-await-expression-member`). Those five rules are off for `e2e/**` only.

## D-027 Edge Functions ship as single-file bundles (supersedes the import part of D-009)

`supabase functions serve` mounts only `supabase/functions/` into the edge runtime, so the adapters' imports of `../../packages/*` fail to load ("Module not found", verified on CLI 3.5.0 / edge-runtime 1.80.0), and `--use-api` deploys were never verified to bundle them. `scripts/bundle-functions.sh` (`bun run bundle:functions`) bundles each function with `bun build` into `supabase/functions/<name>/bundle.js` (gitignored): Nett's own TypeScript is inlined through the `@nett/*` paths in `supabase/functions/tsconfig.json`; npm and URL dependencies stay bare and the runtime resolves them with `supabase/functions/deno.json`, so versions are pinned in one place. `config.jsonc` points each function's `entrypoint` at its bundle. Run the script before `supabase functions serve` and before `supabase functions deploy ingest mcp`. `deno check` still checks the TypeScript sources. Cost: one build step before serve/deploy; a stale bundle runs old code, so CI/deploy must always rebuild.

## D-028 Integration branches get CI on push

Builder branches that land together are merged and conflict-resolved on an `integrate/**` branch, then go to main through one PR. CI also runs on pushes to `integrate/**`, so the exact commit the PR merges always has a full-suite run, even when GitHub delivers `pull_request` events late (as during the 2 Dec Actions outage).

## D-029 SheetJS is inlined into the edge-function bundles

SheetJS 0.20.x ships only from cdn.sheetjs.com (npm has an outdated 0.18.5 with known prototype-pollution and ReDoS advisories). Supabase's hosted bundler refuses URL imports from that host, so `scripts/bundle-functions.sh` inlines `xlsx` from the tarball pinned in `bun.lock` while every other dependency stays external. Deploy with `bun run deploy:functions`, which also passes the shared import map explicitly (the hosted bundler ignores it otherwise).

## D-030 Texts from non-bank senders are never stored

Ingest used to insert the original before checking the sender allow-list, so anything a misconfigured Shortcut forwarded (including one-time codes worded without "OTP") was stored verbatim as `ignored`. The sender check now runs first and a non-allow-listed text is dropped without storage; only the outcome is audited. The OTP detector also covers "login/security/authentication code", "TAN" and "never share this code" phrasings.

## D-031 Routing aliases are unique per bank

Found by the acceptance journeys: two accounts at different banks can end in the same four digits (the scenario's ComBank 8000000001 and Sampath 100000000001 both end in 0001), and the owner-wide unique constraint on `account_aliases` refused the second account. Routing was already bank-scoped (the SMS sender decides the bank), so card endings, suffixes and account numbers are now unique per (owner, kind, value, bank), kept in step with the place by trigger; payee patterns stay unique per owner.

## D-032 Web deploys from a clean export

Vercel Hobby blocked two CLI production deploys with "the commit author doesn't have permission to create deployments", while other deploys of commits with the identical author went through. `scripts/deploy-web.sh` deploys from a `git archive` of HEAD (no `.git`), so no commit metadata is sent and the deploy is attributed to the token owner. `.vercelignore` keeps screenshots, tests and generated files out of the upload.

## D-033 Deferred ledger checks run as their owner

Found by the acceptance journeys' cleanup: deleting an account that had ledger data returned 500 from the Auth Admin API. Cascades from `auth.users` run as the table owner, but the deferred balance check fires at COMMIT as the committing role (`supabase_auth_admin`), which has no access to schema `nett`. The two trigger wrappers are now `SECURITY DEFINER` with an empty `search_path`; the helper they call has no grants, so it cannot be used to probe other users' transaction ids. A DB test deletes a user as `supabase_auth_admin` itself.

## D-034 Setup progress counts what exists

Found while capturing the production demo: Home said "Finish setting up, 0 of 4 done" on a workspace with accounts and four reconciled statements. Steps were marked done only by tapping Continue in `/onboarding`, so an owner who added accounts or imported from the normal screens never saw progress. `getProfile` now treats each step as done when its flag is set or the thing exists:

- **Accounts:** a live bank or card account.
- **SMS:** a live device token.
- **Statement:** a reconciled or held import.
- **Agent:** a live, unexpired agent token, or an OAuth connection.

The demo workspace never offers setup, because it refuses devices and agent tokens, so two steps could never be finished there. Where `/onboarding` resumes still follows Continue alone (`onboarding.continued`): resuming from what exists sent an owner to step 2 the moment their first account saved, before they could add a second (caught by the production acceptance run).

## D-035 No transaction outlives its request

Found by the production acceptance run: after a dozen journeys, every signed-in page timed out. Production had app sessions "idle in transaction" for minutes, stopped between two back-to-back statements of `withUser`, with `idle_in_transaction_session_timeout` at 0. Vercel suspends an instance once no response is in flight. Work still running at that moment froze mid-transaction:

- a section render that was abandoned
- a request the browser cancelled
- a loader nobody awaited

Each frozen transaction pinned a Supavisor connection until the pool starved. Five ordinary page loads reproduced it; blocking link prefetches did not stop it.

Two layers:

1. **Web app:** every promise that opens a transaction goes through `keepAlive`, which registers it with Next's `after()` (the platform's `waitUntil`), so the instance stays up until it commits or rolls back. That covers readers, Server Actions, the demo sign-in and the three route handlers.
2. **Database:** `nett_app` gets `idle_in_transaction_session_timeout = 30s`, so anything that still freezes (an edge function at its wall clock) is ended within 30 s. That is far above any real pause inside our transactions; the longest is a same-region Storage upload.

The stuck sessions were terminated by hand once, which only rolled back work that could not finish.

## D-036 Paid add-ons declined for now

The owner declined three items for now (3 Dec 2026):

- **GitHub Pro ($4/mo):** no branch protection, and no merge queue (not available on a personal private repo anyway). "Only green CI reaches main" stays a working rule: every change lands through a PR whose checks pass before merging.
- **Blacksmith runners:** CI stays on free GitHub-hosted runners. The `CI_RUNNER` repo variable stays unset, so switching later is still one setting.
- **Custom email sending (SMTP):** the Supabase default mailer stays (D-017). Magic links only reach members of the owner's Supabase org, at about 2 per hour, so inviting other users needs SMTP first.

**Re-confirmed (3 Dec 2026, night):** the owner declined custom SMTP again, after the email-link failures and the 2-per-hour limit.

- The built-in mailer stays, so links work through the implicit flow and passkeys are the everyday path (D-046).
- `docs/email.md` keeps the ready steps for Gmail, Zoho Mail and Resend (`scripts/auth/push-email-config.ts --smtp` presets), for when that changes. Nothing is switched on.

**Amended 4 Dec 2026, protection on `main`.** The GitHub Pro line no longer describes the repo. A repository ruleset on `main` was activated without a paid plan, and its enforcement was proven: a probe ruleset rejected a force-push with GH013. The ruleset enforces:

- PR-only changes
- squash merges only
- linear history
- the required checks `lint`, `typecheck`, `test-unit`, `migrations`, `test-db` and `build`
- no force-push and no deletion
- no bypass, the owner included

No approvals are required in this solo repo; the independent review rule stays a process rule (`docs/workflows/development.md`). The exact rules are in `docs/workflows/pull-requests.md`. The other two declined items stand.

## D-037 Post-deploy acceptance run in CI

Caught by hand twice on 3 Dec: a pool-starving outage (D-035) and an onboarding regression (D-034) passed unit, DB and build checks, and only the journeys against production found them. `.github/workflows/e2e-production.yml` runs the ten journeys on mobile (WebKit, 390 px) and desktop (Chromium, 1440 px) against production, with no retries.

- **Trigger:** `scripts/deploy-web.sh` starts it after every successful production deploy, passing the deployed commit. It can also be started from the Actions tab (`workflow_dispatch`).
- **Cost:** free GitHub-hosted runners only, about 6 minutes a run against the free plan's monthly minutes. One run at a time, never cancelled by a newer deploy. Browsers are cached; traces are kept 7 days on failure.
- **Configuration:**
  - Repo variables: `E2E_BASE_URL`, `E2E_SUPABASE_URL`, `E2E_SUPABASE_PUBLISHABLE_KEY`.
  - Repo secret: `E2E_SUPABASE_SECRET_KEY`, the production Supabase secret key, with admin rights over the database.
  - Setting that secret widens where secrets live beyond Supabase, Vercel and the untracked local env file. The owner approved it on 3 Dec 2026. The values were set with `gh secret set` / `gh variable set` from the local env file and never printed.
  - If the secret is ever removed, the deploy script says the job is not configured and does not start it. A run started without configuration fails loudly; it never skips.

## D-038 Investment places on Home show their value, not their cost

`AccountSummary.balances` for an investment place is its ledger balance: what was paid in. Home, the group totals and the account header show the holdings' current value instead (MMF units × latest price, a deposit's accrued value, an asset's valuation), the same figure Plan shows, read from `getHoldings` (`lib/home/investments.ts`). `AccountSummary` keeps its ledger meaning, so MCP's `get_balances` and Safe to spend are unchanged. Cost: an investment place has two figures, cost in the ledger and value on screen; when holdings fail to load, Home falls back to the ledger figure.

## D-039 The hero subline is two facts in whole rupees

_Superseded in part by [D-129](#d-129-safe-to-spend-the-last-paydays-pay-less-bills-and-savings-to-the-next-payday-nothing-before-a-payday): before a payday the hero shows no number and no subline, only one line, and the info button now reveals the one-line explanation._

The line under Safe to spend is `Rs 146,493 left · 24 days to 26 Dec`. It is rounded half away from zero to whole major units by `roundToWholeMajor`/`formatMoneyWhole` in core money (integer maths only), and only in this line. The hero figure stays exact. Edge wording:

- **Last day:** "1 day, ends today".
- **Past payday:** "payday is late".
- **Overspent:** "Rs 0 left" (clamped).
- **No payday seen yet:** "Rs X to spend · no payday yet".

"After savings and set-asides" sits behind a 44 px info button (`aria-expanded`, works by keyboard and touch), not a hover tooltip.

## D-040 One freshness chip on every balance, amber after 7 days

Every place gets the chip style of "Verified to":

- **Cash:** "Counted today / yesterday / n days ago" (`lastCountedOn`, the owner's time zone).
- **MMF:** "Price as of".
- **Manual asset:** "Value as of" (`valueAsOf`).
- **Fixed deposits:** none, because their value follows from their terms.

A place with several holdings is dated by the oldest, so the chip never claims more freshness than its weakest part. Every chip, "Verified to" included, turns stale when its date is more than 7 days before the viewer's today. Stale chips are amber with a clock, never red, because stale is not wrong. The warning token pair passes AA on both its tint and the surface:

- **Light:** `#7a5600` on `#fdf1cc`, 5.9:1 (6.7:1 on the surface).
- **Dark:** `#f0c45c` on `#2e2710`, 9.0:1 (10.6:1).

## D-041 Desktop Home in two independent columns

From 1024 px, Home is a grid. The left column holds the hero and accounts. The right column holds the questions and then This cycle, so the right side is no longer empty below one question. On phones, the order stays hero, questions, setup, accounts, This cycle.

- **Why This cycle renders twice:** it is static, so it appears once per breakpoint slot (`slot="desktop"` / `"phone"`, separate heading ids) and only one is displayed. CSS `order` would have split the visual order from the reading and tab order. The interactive question stack is rendered once.
- **Fitting 1440×900:** the compaction is `pointer-fine:` only, so touch targets stay 44 px on touch screens. A demo-shaped fixture (5 places, 1 question) measures `scrollHeight` 900. The fixture's default scenario still scrolls, because it adds a setup card and an SMS-only card row the demo does not have.

## D-042 Demo Settings hide what the demo refuses; the demo is named Dilan

In the demo workspace, Settings does not offer Add device, Create agent token or Add a passkey, which the server refuses there (`assertNotDemo`, unchanged). The controls are hidden rather than disabled, because a disabled control invites a tap that can never work. A section that would be empty says "Not available in the demo." The decision is one pure function, `sectionActions(isDemo, count)`. The demo profile is named "Dilan" (`DEMO_DISPLAY_NAME`) when it is seeded and on every reset, so "Your name" is never blank. A DB test covers the reset.

## D-043 The timeline says each thing once

- **Account title:** a timeline scoped to one account takes the account's name as its page heading and tab title. The name sits on its own line, free to wrap above the balance card, and the card is labelled by it. At 390 px neither the name nor the balance is cut, and no type was shrunk. The unscoped page keeps "Timeline".
- **Row subtitles:** a subtitle is built from its parts (category or counterpart, then place) by `rowSubtitle`. A part is dropped when every word in it was already said by the title or an earlier part, after Unicode normalisation, lower-casing, and folding a plural into its singular. A part that adds a word is kept whole: parts are names, and cutting words out of "ComBank Everyday" would misname it. If no part is left, there is no subtitle line. So "Cash, untracked" over the Cash wallet has none, and "Bank fee" is not followed by "Bank fees". On an account's own timeline, rows leave out that account's name (`placePart`), because it is the page heading.

## D-044 Bare bank references get plain-words titles, in the display only

Statement rows such as "100000000001", "IB CEFT CHGS 100000000001" and "100000000001:Int.Pd:03-11-2026 to 02-12-2026" read as noise. A description counts as a bank reference (`isBankReference`) when, split at every character that is not a letter or digit, both hold:

1. It has a reference number: a run of 6 or more digits.
2. Every other piece is digits or a code from `docs/bank-formats.md`: IB, CEFT, CHG(S), INT, PD, TO, SET, QUA, CHRG.

One other word ("SAMPLE", "PAYPAL", "Fee", "DIGITAL BANKING DIVISION") and it is not a reference.

The new title comes only from what Nett knows:

- **Fee:** kind `fee` or category "Bank fees" → "Bank fee".
- **Interest:** kind `interest` or category "Interest" → "Interest".
- **Own transfer:** a `transfer` whose counterpart is "To/From <one of the owner's places>" → "Transfer to/from <place>".

Anything else keeps the raw text. Nothing stored changes. Search still matches the raw text, and the detail sheet shows it as "Recorded as …" under the plain title.

Follow-ups:

- The code list grows only from documented formats.
- Question cards still show the counterparty as printed.

## D-045 The activity log never shows an internal identifier

Rows come from one pure function, `activityRow`:

- **What:** a label from the table, such as "Demo data reset automatically". An action the table does not know yet gets general words for its family, such as "You made a change", never its name.
- **Who:**
  - you on the web
  - your device, agent token or connected app, by the name you gave it
  - Nett, for scheduled work
- **Hidden:** the labels Nett gives its own parts ("Scheduler", "Push dispatcher", "Demo seed", "Demo sign-in"), and an unnamed OAuth client's id.
- **Kept for tools and tests:** the raw action, as `data-action` on the row only.

The label test renders every emitted action with every actor (Nett's own actor labels are scraped from the source) and every outcome. It fails on any action id, snake_case word, `cron.`/`web.`/`mcp.`/`ingest.` name, UUID or actor-type code. Cost: J10 asserted the raw `mcp.get_balances` / `mcp.resolve_question` text in the log. It must now assert the labels ("Agent read your balances", "Agent answered a question") or `[data-action="mcp.get_balances"]`.

## D-046 Sign in with a 6-digit email code; say which limit and when

The owner could not sign in on his iPhone. A magic link opens Safari, so the installed app stayed signed out. And the screen said "Too many sign-in emails. Wait a minute" when the real limit was project-wide and hourly.

- **The code is the primary sign-in.** One email carries the 6-digit code, big, and the one-tap link underneath. The code is verified in a server action, so the session cookies land in whichever app or browser asked. "I have a code" takes a code requested on another device. Codes are 6 digits and live 15 minutes (`mailer_otp_length`, `mailer_otp_exp`).
- **Templates and settings are reproducible.** `supabase/config.jsonc` and `supabase/templates/` drive local Supabase. `scripts/auth/push-email-config.ts` sends the same six values to the hosted project: dry run by default, only those keys. The orchestrator runs it against production.
- **Two limits, two messages.** Supabase answers both with `429 over_email_send_rate_limit`. The message tells them apart: "you can only request this after N seconds" for the same address, "email rate limit exceeded" for the hourly limit. The first is counted down in real seconds. For the second, Nett logs when it asked for each email (`nett.auth_email_sends`: no address, no user), and says "try again after <oldest send in the last hour + 1 hour>". That is never earlier than the truth for a sliding window or a token bucket. With nothing logged (another sender used the quota) it says "within the hour". The browser formats the time in its own zone.
- **Wrong and expired codes look the same to Supabase** (`403 otp_expired`). The screen uses what it knows: a code it sent over 15 minutes ago has expired; otherwise the code is wrong; a code from elsewhere may be either.
- **Passkeys are already discoverable.** `registerPasskey` passes GoTrue's options through, and GoTrue asks for `residentKey: required` (checked in GoTrue v2.199.0's source and on a running server; a Chromium virtual authenticator stores a resident credential). After a code or link sign-in, the shell offers a passkey once. It is not shown in the demo, without a platform authenticator, or after a passkey sign-in, and "Not now" holds for 30 days on the device.
- **Custom SMTP is prepared, not switched on** (`docs/email.md`: Resend, what the owner must provide, `--smtp`, how to roll back).
- **The journeys never send email.** They mint the code with the Admin API (`email_otp` from `generate_link`).

**Status (3 Dec 2026): codes are built but off.** Supabase refuses template changes on free-tier projects that use the built-in mailer ("Email template modification is not available for free tier projects using the default email provider"). So the live email carries only the link, and no code can be added to it. The owner kept custom SMTP and paid plans deferred (D-036), so:

- **Off by default:** the code step stays off unless `NETT_EMAIL_CODES=on`. Then the sign-in screen sends a link, says it works once for 15 minutes and opens in the browser, and points the Home Screen app to passkeys. It never asks for a code: no "I have a code", no Code field, and a unit test fails on any copy that mentions one. The server refuses code checks too (`verifySignInCode`), because Supabase still mints a 6-digit code with every link email and the server action is reachable without the screen.
- **What was applied:** `scripts/auth/push-email-config.ts` sends only the code settings by default (`mailer_otp_length` 6, `mailer_otp_exp` 900, applied to production). It refuses `--templates` until custom SMTP is configured.
- **Turning codes on later:**
  1. configure SMTP (docs/email.md)
  2. push the templates with `--templates --apply`
  3. send a real code email and check it arrives
  4. set `NETT_EMAIL_CODES=on` in Vercel and `E2E_EMAIL_CODES=on` as a repo variable
  5. the post-deploy run then exercises J11's code flow
- **Not verified:** email-code delivery. J11's code flow (typed, pasted, wrong code) passed against a local server with codes on and codes taken from the Admin API on production, which proves the screen and verification, not the email.

**Amended (3 Dec 2026): email links use the implicit flow and land on "Continue to Nett".** Every link the owner tapped on his iPhone ended "expired or already used". Production showed why: his PKCE flows were verified at Supabase (`auth_code_issued_at` set, 17 to 20 seconds after each request, so not a scanner) but never exchanged. The link opened in a browser without the PKCE code verifier: the mail app's own browser, or Safari after asking from the Home Screen app. The template cannot change on the free tier, so the link stays Supabase's `/verify`. What changed:

- **The email asks for the implicit flow.** `@supabase/ssr` always sets `flowType: 'pkce'` (0.12.7 overrides any `auth.flowType`), so the email is sent from a plain `supabase-js` client with `flowType: 'implicit'`, no storage and no session. `/verify` then redirects to `/auth/continue` with the session tokens in the URL fragment, and any browser on any device can finish it.
- **An interstitial POST, not an automatic GET.** The landing page clears the fragment at once and waits for a tap on **Continue to Nett**, which posts the tokens to `/auth/continue/session`. That handler checks the `Origin` (no other site can post), verifies them with Supabase and sets the cookies. A tap, not a script, signs the browser in. (Corrected 4 Dec: the tokens do reach history. See "Hardened" below.)
- **Prefetch is still possible, until custom SMTP.** `/verify` spends the one-time token on any GET, so a mail scanner that fetches the link first spends it. Nothing in the app can stop that while the template is Supabase's. The screen then says so ("already used or has expired: mail apps and link scanners sometimes open a link before you do") and points to a passkey first. J14 pins it: prefetch, then open.
- **Custom SMTP would close it.** With templates editable, the email can link to a page of Nett's own, so a GET spends nothing and a scanner cannot use the link up. The 6-digit code (codes on) avoids links altogether. (Corrected 4 Dec: not `/auth/confirm` with a lookup, which was an oracle; the design is under "Hardened".)
- **Copy never sends people for a new link first.** Each email spends the hourly limit (two an hour on the built-in mailer), and a new link fails the same way where the first did.
- **Kept:** codes off, passkeys and the passkey offer after an email sign-in (now set by the POST), the limit messages, `/auth/callback` for PKCE links already sent (with the "didn't work here" copy where the verifier is missing), and `/auth/confirm` (retired 4 Dec, see "Hardened").
- **Configuration:** Supabase must allow redirects to `<site>/auth/continue`. Locally it is listed in `supabase/config.jsonc`; the hosted project allows any path on its Site URL's host, which covers it (to check once, read-only, before relying on it).

**Hardened (4 Dec 2026), after two security reviews.** The first found two things in the amendment wrong; the second found the first round's `/auth/confirm` page was worse than what it replaced.

- **The fragment stays in history.** `replaceState` clears the address bar and the tab's history, but the browser's own history database keeps the URL it navigated to (Chromium's History DB, checked), and that history may sync to other devices. A mail scanner or proxy that fetches `/verify` gets the whole session in the `Location` header, not just a spent token. The session's refresh token stayed the browser's, and GoTrue still exchanges a refresh token one rotation old, so any copy stayed usable indefinitely (checked: exchanged from outside the browser after the tap).
- **Login CSRF through the page itself.** The `Origin` check stops other sites posting, but `/auth/continue` posts whatever session its fragment carries, from this site. Anyone with an account (production creates one on email sign-in) could send a link carrying their own session, and one tap signed the visitor into it.
- **A link-guessing oracle.** The first round gave `/auth/confirm?token_hash=…` a GET that named the account for a live hash. GoTrue's hash is `sha224(email + 6-digit code)`: a million values for a known address, and the GET answered without GoTrue's throttle, so a live link could be found by guessing (238 guesses a second on a synthetic account) and the account taken over.
- **A masked address** ("o•••@gmail.com") was beaten by any address with the same first letter and domain, and an ended session's access token kept working in the app for up to an hour, because `getClaims` checks only the signature.

What is in place now:

- **The tap swaps the session.** The page posts only the access token. Auth verifies it, the link's session is ended (`/logout?scope=local`: its refresh token is gone), and a fresh session is minted on the server, the way demo sign-in is (Admin `generate_link`, then `verifyOtp`), whose tokens were never in a URL. If the link's session cannot be ended, nobody is signed in.
- **The full address is shown, and only a recent email-link session is accepted.** The button reads "Continue as <full address>" (from the token, unverified, display only). The server accepts only a session an email link made at most 15 minutes ago (`amr` method `otp`, which refreshing keeps; sign-up confirmations carry `otp` too, checked), whose `sub` is the user Auth reports, and never the demo workspace (anyone can hold a fresh demo session). A refused session is ended as well. **This names the account so the person can refuse it; it does not make login CSRF impossible:** a session the sender made for their own account from a fresh link passes every server check.
- **An ended session's tokens stop working at once.** `getSessionUser` asks `nett.session_is_active` (migration `20261204100200`: security definer, search path pinned, for `nett_app` and `service_role` only) whether the token's session still exists, once per request, and treats an ended session as signed out. An error (Auth or the database not answering) is unknown, not ended: nobody is signed in, nothing is ended, and the page shows its error state. **Deploy order: apply the migration before deploying the web app.** Without it no signed-in page loads until it is applied. (The first version read an error as signed out, so `/auth/session-ended` then ended the live session for good: a database blip, or a web deploy ahead of the migration, signed everyone out. Checked on a local stack.) `requireUser` sends a signed-out browser through `/auth/session-ended`, which clears a dead session's cookies (the proxy reads only the signature and would otherwise loop the browser away from `/sign-in`); a live session, or one that could not be checked, is left alone there. Sign out ends every session of the account (supabase-js's default global scope, checked with two browsers), so a copied token dies with it.
- **`/auth/confirm` is retired, and nothing looks up a token hash, ever.** A GET verifies nothing, looks nothing up and sends every request to `/sign-in` keeping a safe `next`: the same answer for a live hash, a made-up one or none (J14). The lookup function and its migration are gone (never in production). The journeys sign in the way a real email does: an Admin-minted `/verify` link, then Continue on `/auth/continue`.
- **When custom SMTP lands**, the email links to a Nett page whose GET reveals nothing about the hash and whose POST verifies it through GoTrue (throttled by GoTrue itself, never by a lookup of ours), then hands the session to the same "Continue as" step and swap as today. A scanner's prefetch then spends nothing and no session ever sits in a URL.
- **An outage is not a spent link.** When Supabase Auth, or the database behind the demo check, cannot be reached, or Auth throttles the server (429: its per-IP limits count every server-side call from the host's IP), the page says sign-in could not be reached (`link-unavailable`), not that the link was used.
- **A tap restarts the address's resend interval.** Minting the fresh session sets the account's `recovery_sent_at`, so asking for a new link for that address within the interval (60 seconds by default) is refused although no email was sent (checked: a second browser asking right after a tap). The refusal no longer claims a link was sent: it says the address asked for a link or signed in a moment ago.
- **What is left, known and accepted for now:**
  - **A link scanner's own session never ends.** A scanner (or proxy) that fetches `/verify` holds a live session nobody ever taps, so it is never swapped or ended. Only Sign out, which ends every session of the account, clears it, and the owner has no reason to know to do that. Only custom SMTP with the design above closes it. Custom SMTP was declined (D-036): this is one of its costs, for the owner to weigh.
  - **Supabase's own APIs check only a token's signature**, so an ended session's access token is accepted there until it expires (an hour). They expose no Nett data: the Data API serves `public` and `graphql_public` only (checked in `supabase/config.jsonc`, not on the hosted project), and the `originals` bucket has no storage policies.
- **Copy:** a failed link says what happened (used or expired, perhaps by a mail app or link scanner; or sign-in could not be reached), then offers a passkey, then one new link. "Open it in Safari" is gone: the first open spends the token, and links now work in any browser.

## D-047 The iPhone Shortcut ships prebuilt and filters on content

The owner tried the hand-built Shortcut on a real iPhone and gave up: about twenty actions typed by hand. Nett now ships one signed shortcut, "nett" (`apps/web/public/shortcuts/nett-v<n>.shortcut`, built by `scripts/shortcut/generate.ts`, `docs/shortcut.md`). The user taps **Add the Nett Shortcut**, pastes a token once and makes one Message automation whose only action is **Run Shortcut → nett** (iOS 26; on iOS 27 the shortcut carries that trigger itself, v4 below).

- **Token by import question.** The token's Text action is wired to an Import Question, so Shortcuts asks for it once, when the shortcut is added. One signed file serves every user, and no token is ever embedded in a file.
- **Content, not sender.** Message automations cannot pick bank senders, and some pass no usable sender (an empty one, or a contact's name). The shortcut stops unless the text matches the **bank alert pattern**: the union of the content signatures each bank plug-in declares per alert type, next to its templates. A parser can only return declared types, so a new template without a signature fails the type check and `shortcut-patterns.test.ts`.
- **Signatures span whole templates (v3).** Fragment signatures let `I took 5000 from your card ending 1234 lol` leave the phone. Each signature now covers its template's merchant, amount, date, time and card ending (or Sampath's head and closing date), proven against every fixture, the scenario corpus, lenient forms and generated alerts. A personal text can still be written to look like an alert, so the guide says what is true: the shortcut only sends texts that look like a bank alert, and Nett keeps only real alerts and never stores anything else.
- **One-time codes stop on the phone (v3).** The review found the phone's OTP pattern narrower than the server's `isOtp`: an alert-shaped OTP, or one with a zero-width space, was sent. The server's OTP, code, money-alert and footer patterns are now shared sources in `packages/core/src/parsers/otp.ts`, and the shortcut runs `isOtp` step for step. Replace Text removes invisible characters and the banks' do-not-share footers, then any OTP mention stops it, unless it is a money alert with nothing code-like left. `shortcutDecision` is that logic in JavaScript; a test interprets the generated workflow on the whole corpus, and `check-icu.ts` runs it in ICU. The phone has no NFKC: code words in compatibility forms pass it, and the server's `isOtp` drops them (`PHONE_GAP_TEXTS`).
- **ICU subset.** Match Text runs ICU regular expressions; the patterns stay in the subset ICU and JavaScript read alike, which `icuSubsetProblems` enforces. `scripts/shortcut/check-icu.ts` runs the whole corpus through `NSRegularExpression` on a Mac.
- **Drift.** `shortcut/manifest.json` records the patterns, URL, version and file hashes. A test fails when the parsers or the generator change without a rebuild, re-sign and version bump.
- **Serving.** The Shortcuts app declares `com.apple.shortcut` by the `.shortcut` extension only, with no MIME type. So the file is served as `application/octet-stream`, as an attachment named `nett.shortcut` (which also names the shortcut "nett"), and cached for a year as immutable at a versioned path. The proxy does not ask for a session there.
- **Test alert.** "Send a test" runs the shortcut with a ComBank-format alert carrying `NETT-TEST`. Ingest answers `202 test` after the token check and rate limit, audits `ingest.test` and stores nothing; the token lookup marks the device as heard from, so the live check turns green.
- **The trigger ships inside the shortcut (v4, iOS 27).** iOS 27 has no Automation tab and no Run Immediately: an automation is a shortcut whose first line is its trigger. The owner, on iOS 27, could not follow step 2. v4 is v3's actions unchanged plus a Message trigger, "Message contains" a single space, in the root key `WFWorkflowTriggers` (format in `docs/shortcut.md`). It is learnt from macOS 27.2's WorkflowKit, exported iOS and macOS 27 automation shortcuts, and the owner's import of the candidate, which Shortcuts showed as "Message contains ' '". `shortcuts sign` signs any plist, so signing proves nothing about a trigger; the import did. Whether a trigger runs is not in the file: an imported one arrives with **Automation off and Confirm Before Run on**, so step 2 is now "Turn it on" (Library → nett → Edit → › → Automation on, Confirm Before Run off, Allow Running When Locked).
- **iOS 26 behind a disclosure, not by user agent.** Safari has frozen the iOS version in its user agent at 18.x since iOS 26 (18_6, then 18_7), other iOS browsers report it differently, and the Home Screen app is a third case. The version cannot be told reliably, so the iOS 27 steps show and the iOS 26 automation sits under a collapsed "On iOS 26?".
- **One test by hand first.** A newly added shortcut asks once ("Allow … to connect to …?") before its first request; on a Mac the run waits for that answer. An automated first run could wait the same way, so the check step asks for **Send a test** once by hand and **Always Allow**.

Cost: rebuilding the file needs a Mac (`plutil`, `shortcuts sign`), and every change ships as a new version. Phones that added an older version keep running it until they add the new one.

## D-048 Alerts without a usable sender are routed by their content (amends D-030)

D-030 dropped any text whose sender was not a bank the user has. `shortcuts://run-shortcut` test runs and some Message automations pass no usable sender: none at all, or a contact's name. Those real alerts were dropped. Now:

- A sender that is a bank's sender id still decides alone: that bank if the user has it, dropped otherwise.
- **A number never vouches for a text.** A sender made only of digits and phone punctuation (`+ ( ) . -` and spaces, at least one digit: phone numbers and short codes of any length) is dropped unstored, like a non-bank text. The reason: a stranger who knew the owner's number and the ComBank template could otherwise create estimates, and a fake "cancelled" alert could void a real pending purchase. A number longer than 32 characters stays a number (cut to length), so it never becomes "no sender".
- With no sender, or a contact's name (contacts are people the owner chose), the text is stored only when exactly one of the user's banks reads it as an alert. It is stored under that bank's sender id, so the same alert with and without a sender is one message. None, or more than one, and it is dropped: a guess is never stored.
- Non-bank texts are still never stored, OTPs are still dropped first, and the audit records a bank sender id, `none` or `other`, never a contact's name or number. Names longer than 32 characters count as no sender instead of a 400.

## D-049 Questions group by the rule their answer would teach

A real four-month history import raised about 300 questions, one per payment. Nobody answers that many, and most were the same few merchants. Open "what was it?" questions now group, and one answer files a whole group and saves the rule (contracts-5 §A, ARCHITECTURE §6.4).

- **One pattern function.** The group key and the rule come from the same `subjectPattern`, so a rule derived from any member matches every member (a property test over every non-tag action, transfers included). Direction and currency always split groups; so does the question kind, with `#<kind>#<currency>` added to the key only when a key actually splits.
- **Merchant rules are no longer scoped to a place, even for transfers.** A merchant group spans places (the key has no place), so a transfer rule scoped to one place would miss members. Instead a transfer rule never applies to a transaction on the place it transfers to. Description rules stay scoped to their place, and so does their key.
- **Keys are stored and kept in step by the engine**, not computed by SQL: the normalisation lives in TypeScript, and a statement row confirming an SMS can change the subject. Questions raised before the migration need `scripts/backfill-question-groups.ts`, run once after deploy.
- **A group answer is every member's answer.** Each member is answered and filed exactly as `answerQuestion` would (full confidence, not the 95 a rule application gets), then the rule is saved once from the newest member and stamped on every member, so Undo sends them all back (`rules.source_group_key`; for a single answer the answered transaction still stays). It is all or nothing, and it always saves a rule: a group answer that saves none would be a bulk edit with no Undo.
- **An option is read against the question the client saw.** Option ids are positions ('a'..'d') in one member's list, and the newest member can change between reading the queue and answering (a newer payment, a moved ranking), so "a" could file the whole group, and save its rule, under another answer. The web sends the option's action as a custom answer; MCP `resolve_group` sends `optionId` with `questionId` (the representative it read), which must still be an open member. Every member stores the action it was filed with, never `{ optionId }`, which would name a different answer in each member's own list.
- **Singles keep a share of the queue.** With more groups than the limit, every single question was hidden; while there are groups, `min(10, singles, limit - 1)` slots stay for singles.
- **Progress never goes backwards** (this replaces both the contract's formula and the first fix). Counting from the oldest open group's creation moved the start of the backlog with every answer: two imports showed "1 of 4", then "0 of 2" after one more answer, and answering a single question raised both numbers. Now every question records when it left `open` (`resolved_at`, set by a trigger, so auto-resolved and superseded questions have it too), and progress is rebuilt from how many questions of each group were open over time: the backlog is the run of overlapping groups that reaches today; total = keys that formed a group (two or more open at once) in it, taught = those with no open group now. Answering a group raises taught, a single changes nothing, new groups raise total, and only Undo lowers taught (a group taught in an earlier, finished backlog comes back as a new one: total + 1). Questions resolved before the migration take `answered_at`, or `created_at` when there is none, which can only shorten old groups. Cost: the queue reads one row per group key and instant (raised or resolved), not per question.
- **History never pushes.** A statement import's question about a payment more than 14 days before the import (owner's day) sends no instant push; it stays urgent, so it still sorts first and counts in the digest. SMS questions are unchanged, and questions without a transaction push as before.
- **Today's list is kept.** `review.listOpenQuestions` is the one-by-one list the Questions screen and the demo seed read; `getReviewQueue` returns the groups. UI run 5 builds the group view.

Cost: a group answer rewrites each member's lines in one transaction (fine for the tens to low hundreds a group holds); the stored key is one more thing kept in step on every posting; and an owner's queue reads every open question to group it (the queue was already capped at 200 shown).

**Accepted breaking change (3 Dec 2026):** MCP `get_review_queue` now returns `{ groups, singles, progress }` instead of `{ questions }`. An agent built against the old shape stops finding its questions. Nett is pre-1.0, the owner's own agent is the only client, and the tool description documents the new shape, so no compatibility field is kept.

## D-050 Banks and wallets come from one registry, checked against CBSL, with logos taken safely

Parts superseded by D-130: the badges, the 80 px raster cap, the monogram rule and the tile.

**Registry.** `packages/core/src/institutions.ts` lists the institutions a place can belong to:

- **Banks.** Every bank on the Central Bank of Sri Lanka's lists of licensed commercial banks and licensed specialised banks that may take deposits from the public. Checked on 3 Dec 2026 against both lists, "as at 1st December 2026" (URLs in `docs/brand-sources.md`).
- **Wallets.** Dialog Genie, FriMi and PayPal.

`accounts.bank_code` stores the code, now on wallets too. `createAccount` / `updateAccount` refuse a code that is unknown or of the wrong kind.

**What the CBSL check changed:**

- **Confirmed:** all 19 banks the owner listed are licensed. "HDFC Bank of Sri Lanka" is CBSL's "Housing Development Finance Corporation Bank of Sri Lanka". "Pradeshiya Sanwardhana Bank" links to rdb.lk, the Regional Development Bank's old site.
- **Added:** the nine other licensed commercial banks (Bank of China, Citibank, Deutsche Bank, Habib Bank, Indian Bank, Indian Overseas Bank, MCB Bank, Public Bank Berhad, State Bank of India) and the State Mortgage & Investment Bank, a specialised bank. A picker missing someone's bank forces a wrong choice, and "licensed and takes deposits" is a rule anyone can re-check. Whether a bank serves retail customers is not.
- **Left out:** Sri Lanka Savings Bank. CBSL has told it to stop taking deposits while National Savings Bank absorbs it.
- **Not covered:** licensed finance companies also take deposits. They are not banks, and they stay out until someone needs one (follow-up).

**Badges never overclaim.** A bank's badge is derived from the parser registry: "SMS + statements" for ComBank and Sampath today, "Manual" for every other bank and wallet. The owner asked for "Statements & manual" on every non-parser bank, but that would promise statement import Nett cannot do. A bank's badge changes by itself when its parser lands.

**Logos.** Each logo is the institution's own mark, from its own website or press kit, stored in the repo and never hotlinked. Sources and dates are in `docs/brand-sources.md`.

- **Pipeline (`scripts/logos/import.ts`):** each download goes into a fresh temp directory. SVGs are optimised with svgo 4.0.0, then refused if anything could run, load or embed (`svgProblems`). Rasters become PNGs at most 80 px on the longest side, twice the 40 px tile.
- **Ongoing check:** `assets.test.ts` re-checks every committed SVG, and checks that the registry and the folder name the same files.
- **Rendering:** logos render only through `<img>`, which never runs scripts or loads anything.
- **Opened on their own:** a logo URL opened directly is a document on Nett's origin. So `/institutions/*` is served with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` and `X-Content-Type-Options: nosniff` (`lib/institutions/files.ts`, checked by S02). `<img>` rendering is unaffected.
- **The tile:** each logo sits on a white plate with a hairline, in both themes, because logos are drawn for white. A square mark (emblem, symbol, app icon) is used when the site publishes one; otherwise a compact lockup. Nothing is cropped or recoloured.
- **Monograms:** a monogram tile shows instead of a logo that would be illegible at 40 px or blurry. It also shows when the site refused automated downloads. Pan Asia and Union Bank serve bot challenges, which Nett does not get around. HBL, IOB and FriMi did not serve one. 23 institutions have logos, 9 have monograms.

**The picker.** A select-only combobox (`[combobox] "Bank"` / `"Wallet"`) opens a dialog: a bottom sheet on phones, a popover from 768 px. Inside is a `[searchbox]` over an ARIA listbox, which a native `<select>` could not hold: it needs tiles, badges and search.

- **Keyboard:** focus stays in the search field; arrows and Page keys move the active row (`aria-activedescendant`); Enter chooses it and never submits the form.
- **Search:** every typed word must start a word of the name, the short code or an alias. An exact short code ranks first, then names that start with the query.
- **No default bank:** the old select pre-chose ComBank, which quietly filed accounts under the wrong bank.
- **Wallets:** they have no card or account number, because nothing reads them from SMS or statements. They hold rupees or US dollars (PayPal).

## D-051 Dark mode is the owner's "Deep forest", told apart by hairlines, and disabled stays readable

**Dark palette: "Deep forest", the owner's pick (UI run 6).** A deep green-black harmonised with the mint, chosen by him from options shown to him. It replaces the earlier near-black (`#070b09`, `#0d1310`, `#121a16`, text `#e6ede9`, muted `#a2b3a9`).

| Role                         | Token                                                 | Value     |
| ---------------------------- | ----------------------------------------------------- | --------- |
| Page                         | `--nett-canvas` (and the browser chrome)              | `#070C0A` |
| Card, sheet                  | `--nett-surface`                                      | `#0E1512` |
| Raised: fills, chips, toasts | `--nett-sunken`, `--nett-toast-bg`                    | `#141D19` |
| Border (hairline)            | `--nett-line`                                         | `#1E2923` |
| Primary text                 | `--nett-text`, `--nett-toast-text`                    | `#E8EFEA` |
| Muted text                   | `--nett-text-2`, `--nett-toast-muted`                 | `#A9B6AE` |
| Accent                       | `--nett-mint`, primary, positive, focus, toast action | `#86E3A8` |
| Text on mint                 | `--nett-on-mint`, `--nett-on-primary`                 | `#06130C` |

Layers are told apart by hairlines (`#1E2923`, strong `#2C3B33`), not by lighter fills. These eight values are his: `tokens.test.ts` pins them, so no contrast fix can move them. Only the shades around them (subtle text, strong and control lines, tints, chip colours) may change, and only to keep AA, each logged here with the pair, old and new value and ratio.

**No adjustment was needed.** With his values, every pair passes with the existing shades. On the raised surface, the lightest:

- text 14.7:1; muted text 8.2:1; subtle text (`#879990`) 5.7:1, and 4.7:1 on the mint tint, its lowest ground;
- mint 11.1:1; text on mint 12.3:1; the amber warning chip 9.0:1 on its tint, 11.2:1 on a card; attention 8.4:1 on its tint;
- toasts: text 14.7:1, muted 8.2:1, the mint action 11.1:1; control borders (`#647769`) 3.6:1.

`lib/theme/tokens.test.ts` reads `tokens.css` and fails when any of these drops below AA in either theme:

- text, secondary or subtle text on any ground: page, surface, fill, or the mint, attention or warning tint;
- an accent on the plain grounds or on its own tint;
- a toast;
- a control border;
- the translucent pairs the components paint: text on mint at 70% (a chosen answer), the alert's attention text at 90% on its card, and the destructive badge on its 10% (light) or 20% (dark) tint over any ground. The worst of these in dark is 5.8:1.

The tints were added after a review found dark subtle text on the mint tint at 4.38:1; subtle text is now `#879990` (4.7:1 there, its lowest). That covers the browser-chrome colour too, which must match the page.

**Disabled controls** no longer fade to 45 to 50% opacity, which took text below AA. Disabled buttons, inputs, selects and menu items show the muted fill with subtle text (4.8:1 light, 5.7:1 dark): still clearly inactive, still readable. Switches and radios keep their opacity: they carry no text, and the 3:1 graphics rule exempts inactive controls.

## D-052 Home is proven at a real 1440×900 viewport, and a fixed deposit dates its value by its terms

**Desktop fit.** The proof is a real 1440×900 viewport, not a full-page capture. A `demo` fixture scenario has the production demo's shape (D-034): no setup card, and two banks, cash, an MMF and an FD.

- **Demo shape:** `scrollHeight` is 900 and the bottom account ends at 683 px.
- **What changed to fit:**
  - The setup prompt is one row on desktop (90 px, was 144).
  - The left column's gaps are 24 px (were 40).
  - Type, touch targets and provenance chips are unchanged.
- **Exception, not a pass:** the default fixture still scrolls to 992 px, with its last account ending at 951. It combines unfinished setup with a sixth place, an SMS-only card whose import prompt adds about 100 px. Five places with the setup prompt would end near 798 and fit.

**The fixed deposit's freshness line.** A fixed deposit has no price. Its value is accrued from its own terms (principal, rate, start) up to today. So its chips say "Accrued to today" and "Matures <date>" (or "Matured <date>"), from the stored maturity date. Without a stored maturity date the second chip says "Maturity date unavailable": never a guessed date, never "as of" a quote.

The rate and start date are only inside `HoldingView.detail`. Parsing them out of display text would be fragile, so they stay out of the chip until the contract carries them (follow-up).

## D-053 Grouped questions: one tap per merchant, progress that does not vanish

- **The Questions page:** merchants first, as the server sorts them, then every other question unchanged in a "One at a time" region.
- **A group card:** "SAMPLE CAFE", "41 times · Rs 18,450 · Aug–Nov". The total is in whole units (`formatMoneyWhole`). The months show a year only when it is not this year.
- **Its answers:** only options a rule can follow, because a group answer always saves one. The best guess comes first, in the existing best-guess style. "Something else" files a group into a category, income, a person or a transfer. It never voids or records an asset sale, since neither can become a rule. Its rule is always saved.
- **Answering:** one tap hides the card and calls `answerGroupAction`, which is checked with MCP's `resolve_group` schema and goes through `mutate` and `keepAlive`. The toast reads "Filed <n>", "Saved as a rule: <summary>", and Undo; Undo brings the card back.
- **The toast's count is the card's.** The result lists the members and every other open question the new rule filed, and the ids cannot tell them apart. So "Filed <n>" is the card's count, or fewer when some were answered elsewhere first, and anything beyond that is said apart: "It also filed <m> more the rule matched." A "2 times" card is never followed by "Filed 3".
- **A changed group** (answered or split elsewhere) comes back with a calm toast. The refreshed queue shows what is left.
- **Progress** is the section heading: "Teach Nett: <taught> of <total> merchants", with a thin bar. Groups answered here count until the server's own count includes them. The server reports no progress once no group is open. Rather than vanish at the moment everything is taught, the heading stays at "<total> of <total>" for the rest of the visit. The page therefore always renders the group list, which keeps its state through the refresh that follows each answer. It shows nothing only when there are no groups, no progress and nothing was answered in this visit.
- **Sheets and focus.** On a phone, "Something else" (and every shared sheet) moves focus inside when it opens, so Tab and screen readers stay in it. Closing it returns focus to the control that opened it. These sheets open from state, not a Radix trigger, so Radix alone left focus on the page body.
- **Links:** a `?q=<id>` link opens the one-by-one list, because a linked question may be a group member the grouped view does not list on its own.
- **Counting:** Home's card shows the top group. A group counts once in Home's title and the nav badges, because it is one answer.

**Cost to the journeys:** group cards are `[article]`s (contracts §C), so "the first article" is no longer the singles' front card. The `questionOnTop` helper (J3) must look inside the `One at a time` region.

## D-054 No native form controls, and a test that keeps it that way

The owner's rule after real use: nothing in the web app may look like the operating system drew it. A native `<select>` or date input looks different on every OS, ignores the theme, and on a phone opens a system picker Nett cannot style, label or test.

**The primitives** (`components/nett/`, all keyboard and screen-reader complete):

- **Select**: a `[combobox]` named by its label that opens a bottom sheet on phones and a popover from 768 px, over an ARIA listbox (`ChoiceList`: arrows, Page Up/Down, Home/End, Enter, optional search). The bank and wallet picker is the same list. A `chip` variant serves filter rows; a `name` submits the value as a hidden field.
- **DatePicker**: the same trigger and popup around a month grid (WAI-ARIA date-grid keys, min/max, Clear). Dates stay `YYYY-MM-DD` strings computed in UTC, so no time zone can shift a day.
- **Switch** (`SwitchField`, 50 × 30, label and consequence beside it) and **Segmented** (the existing toggle group). Segmented keeps its name; there is one segmented control.
- **ConfirmSheet**, **ActionButton** and the toast helpers (`lib/feedback/`) are D-055.

**The guard is a unit test, not a lint rule** (`lib/guards/native-controls.test.ts`). oxlint can forbid an element but not an attribute value such as `type="date"`, and a JS plugin would put a second lint engine on the pre-push path. The test globs every non-test `.tsx`/`.jsx` under `apps/web/src`, blanks comments (keeping line numbers), and fails on `<select>`, `<option>`, `<datalist>`, `<progress>`, `<meter>`, an input of type date, datetime-local, time, month, week, checkbox, radio, range or color in any quoting, and the retired Radix Select import. The failure names the file, line and what to use instead. Its matcher has its own tests, including what it must allow.

- **Allowed:** text, number, search, file and hidden inputs, which Nett styles itself. Number fields keep `[spinbutton]` (J05 types shares) but lose the browser's spinner; search fields lose the browser's clear button (`globals.css`). File inputs are `sr-only` behind a Nett button (statement import, receipt photo).
- **Radix Select is gone** (`components/ui/select.tsx` deleted): one Select, one look, the same sheet on phones.

**Code owned by other streams.** The Shortcut guide's device steps (`components/shortcut/*`) used `NativeSelect`. Rather than edit their files, `NativeSelect` keeps its props over Select and calls `onChange` with an event whose `currentTarget.value` and `target.value` carry the choice, which is all those callers read. New code uses Select directly; the adapter can go once those files move over.

## D-055 Buttons he can trust: say the outcome, confirm what cannot be undone, show every state

The owner's rules after real use, applied to every action. `docs/ACTIONS.md` is the audit: each action, its label, whether it can be undone, its safeguard, and who owns the fix.

**The primitives** (`components/nett/`, `lib/feedback/`):

- **ConfirmSheet** is the one confirmation: a bottom sheet on phones and a centred dialog from 768 px, both `[alertdialog]` named by the question and described by the consequence.
  - The confirm button says the outcome ("Revoke Synthetic Phone", "Void this transaction"), never "Confirm".
  - `tone="destructive"` styles it destructive. `typedPhrase` asks for a phrase first (case and spacing forgiven, since phone keyboards capitalise; the words must match).
  - Focus starts on the phrase field, else on Cancel, never on the action, so a stray Enter cannot confirm. Focus goes back to the control that opened it (`useSheetFocus`, shared with `ResponsiveSheet`).
  - While the action runs, the sheet is busy and cannot be dismissed, so nobody walks away thinking they cancelled something that went through. This holds where the sheet awaits the server action itself (Revoke, Disconnect, Remove passkey, Undo rule). Void, Remove cap and Import close the sheet at once and show their own pending state instead.
- **ActionButton** with `useActionStatus` shows three states: pressed (the shared press scale), busy (`aria-busy`, a soft pulse, no second tap), then a tick and "Saved" for 2 s. Its accessible name stays the label throughout, so focus and tests never lose it, and the toast announces the outcome.
- **Toasts** (`lib/feedback/toasts.ts`): any toast with an action (Undo, View) stays 10 s, which meets the owner's "≥ 8 s" with a margin. Sonner also pauses while it is hovered or the page is hidden.
- **ChevronLink**: navigation in text is the accent colour with a chevron, never plain muted text. Link rows (`ListRow`, Home's account and category rows) show a chevron and a pressed fill.

**What cannot be undone now always confirms:**

- voiding, on a card or in Something else; this replaces the old "tap again" second tap, which a single ambiguous tap could still trigger;
- revoking a device or token, disconnecting an app, removing a passkey;
- undoing a rule;
- removing a cap;
- sending a statement. The sheet names the file and says an import cannot be taken back, and the e2e `importStatement` helper now confirms it.

**Writes without Undo** rely on a preview until the engine can reverse them: a plain answer, Add payment, Record settlement (ACTIONS.md, "Gaps that need the engine").

**One primary per screen.** On Home, while setup is unfinished, "Continue setup" is the one filled button, so the empty Accounts' "Import a statement" is outline. Onboarding's accounts step still shows two filled buttons while the add-account form is open. Which should lead is the owner's call, asked in the run report.

**Labels.** Every label this run changed is marked _proposed: owner to confirm_ in ACTIONS.md. A connected app now says "Disconnect <name>" on its row, in its sheet and in its toast; before, it read "Disconnect" but was named "Revoke <name>".

## D-056 A setup makes exactly one device

The owner typed "iPhone 14 Pro" in Settings → **Create device token**, followed **Set up the Shortcut**, and **Add the Nett Shortcut** silently made a second device, "iPhone", whose token his shortcut then used. Two devices, and no way to tell which token the shortcut had.

- **The guide sets up the device its link names.** Settings → **Set up the Shortcut** opens the guide with `?device=<id>`. When no shortcut has used that device yet, "Add the Nett Shortcut" re-issues its token (`reissueDeviceToken`), copies it, and the step names the device. Without a link, or for a linked device a shortcut already uses, it makes a new device ("iPhone", "iPhone 2", …) and the step says that name (`guideDevices`).
- **Only the link, never a guess.** A first version also re-issued, without a link, the newest device no shortcut had used. Review showed that kills a token another phone is about to use (a second phone, a hand-built setup), and the shortcut shows nothing when it gets 401: alerts would stop silently. A device made on the page, by step 1 or by hand, never becomes the device a later tap re-issues either.
- **Why re-issue.** A token is shown once and stored as a hash, so the guide cannot copy the one Settings showed. Re-issuing gives the same device a token to copy; the one Settings showed stops working.
- **Why it is safe enough.** Only a device never heard from (`last_used_at is null`) is re-issued, in one `update`, so a device heard from in between keeps its token (`conflict`), and the guide then makes a new device instead of asking again. Revoked, unknown and other people's devices are `not_found`; the demo is refused.
- **Not chosen.** Carrying the Settings token to the guide would hold a secret in the page or browser storage, and a reload loses it anyway. A name field in the guide would make the one tap two; the name typed in Settings is kept instead. The owner decides both (the guide's wording is listed for him).
- **Which device the shortcut uses.** Settings → Devices says it from each device's own `last_used_at`, which the token lookup sets on every accepted request (test alerts included): "Used by your shortcut · last seen <local date, time>", or "Not used by your shortcut yet". Nothing is guessed. The date is the owner's local one (it used to be the UTC date).
- **Tidying a setup that already made two.** `renameDevice` and `revokeDevice`: keep the device the shortcut uses, give it the typed name, revoke the other. A DB test runs exactly that merge.

Cost, in the linked flow only:

- The token Settings showed stops working when the guide re-issues that device. If it was already pasted into a hand-built shortcut and nothing was sent yet, that shortcut gets 401 and fails silently. Step 1 says it replaces the token shown when the device was added.
- Reloading the guide on `?device=X` and tapping again re-issues X again while nothing has been sent with it: a shortcut that already took the first token and has not sent yet then fails silently on 401. Fixing it needs a one-time re-issue flag on the device (a migration); the owner decides whether it is worth it.

## D-057 Start over, and Nett counts from a chosen day

The owner's four-month history import buried him in questions about spending he cannot remember. He wants Nett to count from 1 Nov 2026, and a way to start again. His words decide: the wipe and keep lists, "Track from" defaulting to the 1st of the current month, statement rows, SMS and questions before it left out, the opening balance as the running balance at the end of the day before, Start over in Settings confirmed by typing "start over", and "Nett starts counting from 1 Nov". Everything else below is engineering, or a proposal marked for him.

- **One reset, one list.** `workspace.resetWorkspace` (app) and `scripts/reset-workspace.ts` (operator) run the same `nett.reset_my_workspace`. The wipe is `nett.wipe_owner_rows`, shared with the demo reset, over every owner table except `nett.workspace_kept_tables()`. A table added later is wiped unless kept, and a test fails until it is classified on purpose. Tables with no owner (today only `auth_email_sends`) are listed too (`WORKSPACE_UNOWNED_TABLES`, with why), so every `nett` table is wiped, kept or ownerless, exactly once, and one keyed by anything but `owner_id` cannot slip past. `ingest_rate` is kept with the devices (their rate-limit counters, not ledger).
- **System places come back as for a new user** (`bootstrap_owner`), so a second reset leaves the same content; their ids change each time.
- **The statement cut** is a pure core step after the whole file self-checks (a broken row before the start is still held). The leading rows dated before the start go (bank statements are in date order; a later row dated earlier stays, since dropping it would break the running balance), the statement opens on the start day with the printed balance of the last earlier row, and the rest is planned as before. Rows are renumbered from 0, because `seq` is a row's index everywhere downstream; fingerprints do not use it, so overlapping statements still deduplicate. A statement ending before the start is held `before_track_from`; one that ends after it with no rows from it imports nothing but sets the opening.
- **Dates:** a statement row's own date decides (the running balance follows it). A purchase bought before the start but posted after is recorded, because the balance needs it, and is never asked about. An SMS uses the alert's own time, else when it arrived.
- **Never asked:** `persistQuestion` returns null for a transaction dated before the start, whatever the path, so `raiseQuestion` may return null too (planning then sends no payday notification). One door, rather than a check in each flow.
- **New owners** keep `track_from` null until onboarding's first step continues (it saves the default) or Settings saves a date. A database default would have dated every existing owner, and every test and journey that imports past months.
- **Typed confirmation:** the shared ConfirmSheet (D-055), destructive, with the typed phrase "start over". Case and spacing are forgiven by the sheet's own rule (`matchesTypedPhrase`), since an iPhone keyboard capitalises the first letter. The sheet hands over no text, so the screen sends the phrase once it was typed, and the server action refuses any call without it.
- **The script holds SMS in memory only and replays them after the wipe.** Ingest stores an SMS only for a bank the owner has (D-030), and the wipe removes the accounts, so a replay into the empty workspace would drop every message, with no copy left. `--restore-accounts` re-creates the owner's money accounts from an in-memory snapshot (kind, name, bank, currency, mask and card or account aliases; no balance, no ledger) before the replay, and `--keep-sms-since` without it is refused. Because those SMS exist nowhere else between the wipe and the replay, the read, wipe, restore and replay are one transaction (a failure anywhere leaves everything as it was), the owner's phones are locked for its length so a live SMS is not wiped unread, the dry run is the same transaction rolled back, and `--apply` rolls back unless every kept SMS is stored again or was before the start.
- **Audit:** the reset writes one `workspace.reset` entry with counts. The web also writes `web.start_over`, as every web mutation does. The script's replay is audited as `ingest.sms`.
- **No native date input** (the owner's rule, D-054): the Track-from date is the shared DatePicker, any day up to today (`max`); the server refuses a later one too.
- **Contract changes for the native app** (`apps/ios` and its API read these; nothing removed or renamed):
  - `ProfileView.trackFrom: string | null`: the first day Nett counts (YYYY-MM-DD), null when none was chosen (everything counts). `updateProfile` takes `trackFrom` (today or earlier, else `invalid_input`).
  - `ImportStatusView.trackFrom: string | null`: the same day, beside the imports.
  - `ImportSummary.beforeStart: number`: rows dated before the start, left out. Summaries stored before this change read as 0.
  - `HeldReason` gains `{ kind: 'before_track_from'; message; trackFrom; lastRowDate }`: the statement ends before the start and nothing was imported.
  - `IngestSmsResult.detail.outcome` gains `'before_start'` (with status `dropped`): the SMS was about a day before the start and was not stored. Devices still only see `{"status":"dropped"}`.
  - `raiseQuestion` (and `persistQuestion`) return `string | null`: null when the question is about a payment before the start and was not raised.
  - New use-cases: `workspace.resetWorkspace(ctx, { trackFrom })` (refused in the demo) and `workspace.workspaceCounts(ctx)` (counts only).
  - MCP: `get_import_status` returns `trackFrom`; `import_statement`'s description says what happens to earlier rows.

**Proposed, for the owner to decide:** a later edit to the date applies to statements and SMS that arrive afterwards, and nothing already recorded moves. Also the Settings and onboarding copy beyond his words (including the line when no day is set: "Nett counts everything you've added. Pick a day to start counting from."), Start over's place (before Sign out) and its lists' wording, and whether the script should restore the accounts or leave them for onboarding.

## D-058 One rule for reading typed numbers: a comma only between thousands

Typed prices, quantities and profile numbers used to strip every comma before reading digits. "35,4554" as an MMF unit price became 354554, and "2,5" as a goal quantity became 25: a decimal comma, as some keypads type it, silently scaled the value by 10ⁿ. Amounts were already safe, because `parseAmount` checked the shape first.

- **One rule, in core:** `readDecimal` (`packages/core/src/money.ts`) accepts a comma only between groups of three digits, and the first group can't start with 0. Anything else with a comma is refused as `misplaced-comma`, never guessed: "2,5", "35,4554", "1,00,000", ",5", "1,", "0,500". `parseAmount`, the Plan `parseScaled` and the profile number parser all use it.
- **`parseAmount` reads exactly what it read before,** except for a zero-led group like "0,123", which it now refuses. Comparing old and new over 2.1M generated strings, 9.77M exhaustive short strings and every amount token in the bank fixtures found no other difference.
- **Forms say how to write it:** "Use a dot for decimals, like 2.5, and commas only between thousands, like 1,250". This is a proposal; the owner confirms the wording.
- **Not solved by parsing:** "35,455" is three digits after a comma, so it reads as thirty-five thousand. Showing what Nett read before saving is the owner's product call.

## D-059 MCP answers 503, not invalid_token, when the key set is down

`packages/mcp/src/auth.ts` treated every jose error as a bad token. When Auth's key-set endpoint answered 5xx/429 or junk, or timed out, jose 6 threw a bare `JOSEError` (`ERR_JOSE_GENERIC`), `JWKSTimeout` or `JWKSInvalid`. So an Auth blip became `invalid_token`, and MCP clients may then drop or re-authorise their OAuth connection.

- **Only errors raised while fetching the key set count as an outage** (those three jose codes, and a failed fetch). The answer is 503 with `Retry-After: 5`, `Cache-Control: no-store`, no `WWW-Authenticate`, and `{ "error": "temporarily_unavailable" }`. `Retry-After` is exposed to browsers (CORS).
- **Everything about the token itself stays `invalid_token` (401):** an unknown key id against a healthy set, signature, issuer, audience, expiry, `alg: none`, or HS256. No crafted token was found that produces a 503 unless the key-set fetch really fails.
- **A warm cache keeps working during an outage:** valid tokens pass, bad ones get 401. Only an unknown `kid` (a possible key rotation) gets 503.
- **Not done:** keeping a stale key set when a refetch fails (jose's cooldown counts from the last successful fetch), and the same treatment for the web's session check, which redirects to sign-in on a key-set outage without clearing cookies. Both are follow-ups.

## D-060 The session is checked only for a real request, never in a prefetch

With `cacheComponents` and `partialPrefetching`, every `<Link>` prefetches its route's App Shell: a prerender at request time in which `cookies()` resolves. `getSessionCheck` read the cookies and then ran in full there, for pages nobody opened. It verified the token, where auth-js's session load reads `Date.now()` and Next logs "encountered the unstable value `Date.now()` while prerendering" (the 4 Dec production logs, on `/`, `/onboarding` and `/timeline`). From the batch deployed on 4 Dec it also ran the `session_is_active` query through the 3-connection pool and registered an `after()` task. On a production build one journey (J2) made 312 database transactions, against 133 once prefetches stopped doing this, with up to about 50 prefetches per journey.

- **The rule.** `getSessionCheck` awaits `connection()` before it reads the token or asks the database (`checkSessionAtRequest` over `requestSessionSteps`; tests hold both the order and that the wait is `connection()` itself). Next's docs give `connection()` this job: the code after it runs only for a real request and is left out of every prerender, at build time or for a prefetch. Prefetched shells stop at the pages' `<Suspense>` fallbacks, as they effectively did before the batch: the old `getViewer` read `new Date()` right after `getClaims` and the prefetch ended there.
- **Why not `io()` or `"use cache: private"`.** `io()` would also keep it out of prerenders, but the session check is about this request's session and must never be answered for anything else. A private cache would put the token check and the session query back into every prefetch.
- **Evidence and limits.** On a production build (`next build && next start`, and a server that gives `after()` a `waitUntil` the way Vercel does) the fix leaves no `Date.now()` errors, no `after()` work in prefetches, and the full suite passes. The 300-second function timeouts were not reproduced locally: a plain production build of the batch passes there too, and with database latency added both the old and the new build slow down alike. Check a preview deployment with the journeys before promoting.
- **Real requests paid twice too** (measured on the same build and stack). Before the fix, a real page load logged the same `Date.now()` error and did its session and data work twice: `/` cost 34 statements in 16 transactions with 2 session queries, against 17, 8 and 1 after. A prefetch's work did not stop with its response either: the 19 prefetches Home makes ran 44 transactions in the background, against none after. J2 on desktop went from 489 transactions and 142 session queries to 75 and 28.

## D-061 Page reads get their own pool, and nothing waits on the database forever

After D-060 shipped (4 Dec), 52 of 58 journeys passed in production, but 6 page loads (`/onboarding`, `/import`, `/settings`) hung until Vercel ended them at 300 s. One session check was cancelled by a statement timeout, although the same query averages 1.3 ms.

**Reproduced locally:** a production build in one process behind Supavisor in transaction mode, 50 ms per round trip, four Playwright workers at once. 53 passed and 5 failed, in 9.6 min, with production's `page.goto` timeouts on `/import` and `/onboarding`. The hangs themselves turned out to be the service worker (D-062); the pool, below, is what made pages slow enough for it to bite. Pool instrumentation showed:

- 1,535 waits over 300 ms for a connection (p50 1.0 s, p90 2.3 s, max 5.6 s), with up to 22 transactions queued behind 3 connections.
- Server Actions held a connection for seconds: question groups 6.8 s on average (9.1 s at most), statement imports 6.0 s (8.2 s). Both are many short statements in one transaction.
- Session checks waited up to 3.8 s.
- No deadlock, and no `after()` work left pending.

**Why pages were slow:** one pool of three per instance, which Fluid compute shares between page renders (each needs several short pooled trips) and Server Actions (some hold a connection for seconds). Nothing bounded a wait or a statement, so any connection that stalls (a slow statement, a pooler connection gone quiet) stalls every request queued behind it, up to the platform's 300 s.

**What changed:**

- **Two pools.** Reads (`getReadSql`, 4 connections: the session check, the viewer's profile, every section's loader) never queue behind writes (`getSql`, 3: Server Actions and route handlers).
- **Give up in time, run nothing.** `withUser` and `audited` take `acquireTimeoutMs`: reads 8 s, writes 15 s. A missed deadline is `PoolBusyError` before the use-case starts. The queued transaction leaves the pool's queue (postgres.js withdraws a queued `begin` on an abort signal), so it never takes a connection from those still waiting; one that got its connection just as the deadline passed ends without running. Nothing is half-written. A use-case that has started is never cut short. 8 s is above the worst wait measured (5.6 s) and below the journeys' 15 s expectations; 15 s outlasts the longest hold measured (9.1 s).
- **Bounded statements.** `nett_app` gets `statement_timeout = 15s` (migration `20261204200000`). Real statements take well under a second. A lock wait is part of its statement, so it stops at 15 s too.
- **No separate lock timeout.** A first version also set `lock_timeout = 5s`. But a reset, an import or a question-group answer holds the owner's rows, the phone's device row among them, for as long as its transaction runs (up to 9.1 s measured). The ingest's device lookup waits on that row outside any try, so at 5 s it was a 500 (5,074 ms in the review's run). The Shortcut does not retry, so the SMS was lost. `runtime-role.test.ts` now asserts no lock timeout, and that a lookup waiting 6 s behind a held lock lands, as `nett_app` (tests otherwise connect as `postgres`, which has no role defaults).
- **A client limit on reads only.** The read pool sets postgres.js's `query_timeout` to 20 s (`READ_POOL`), above the server's 15 s, so while the server answers, its own limit comes first and says what happened. The client limit is for a pooler connection gone silent, where no server limit can help: the read rejects with `QUERY_TIMEOUT` once its 20 s and postgres.js's 5 s cancel wait have passed, instead of holding the page until 300 s. A read-only transaction cut short has no unknown outcome. Writes get no client limit, because a `COMMIT` cut short would leave the outcome unknown; the server's 15 s bounds them.
- **The error row after a busy pool waits 2 s.** A write that gave up with `PoolBusyError` already waited its whole deadline (15 s). Its error audit row is best effort: it waits at most `BUSY_ERROR_AUDIT_WAIT_MS` (2 s) for a connection, not the deadline again. It is still written when the pool frees in that time.
- **One session check per request.** `getSessionCheck` is wrapped in React's `cache()`, so the shell's passkey offer and the page share one check. When its 8 s deadline passes, its query is withdrawn (`withinDeadline` hands it an `AbortSignal`), so a check that missed its deadline never runs later on a connection the waiting requests need.

**After** (same harness, with D-062 too): 60 of 60 passed, in 6.3 min.

- 1,026 waits over 300 ms (p50 0.7 s, p90 1.5 s, max 3.5 s), almost all for the read pool, with up to 25 queued behind its 4 connections. Writes rarely waited (17, at most 2 queued).
- Session checks waited up to 3.2 s.
- Writes held their connection as long as before (question groups 6.8 s on average, imports 6.1 s), now without blocking a page.
- No request gave up, and no `after()` work was left pending.

**A pooler connection gone quiet** (the latency proxy stopped for 16 s): `/timeline` and `/settings` showed their error screen after 8.0 s (`PoolBusyError`, then the session check unavailable), and loaded in 1.1 s and 1.5 s once it resumed.

**Still open:**

- Reads still queue. Each read transaction is about five round trips (begin, role, claims, the query, commit). Fewer trips per read, or fewer transactions per page, would shorten the queue.
- Production is not yet shown.
- Who set the statement timeout that cancelled the session check in production: `nett_app` had none.

## D-062 The service worker never relays a page

After D-061, the same harness still hung four page loads, all on the iPhone (WebKit) project. `page.goto('/onboarding')` waited 120 s for a `load` event that never came, and the page showed its shell with "Loading setup".

- **Traces:** 0.6 s into the load, WebKit reported "Service Worker context closed".
- **Server:** the connection was closed from the browser's side 0.6 to 4 s in, while the page was still streaming.
- **Production (4 Dec, Chromium):** the same shape. The page and the worker's own fetch each got headers in 85 ms and never a body.

**Cause:** `sw.js` answered every navigation with `respondWith(fetch(request))`, so every page streamed through the worker. A Next page streams for seconds while its data loads. If the browser stops the worker in that time, the page loses the rest of its stream: WebKit says so, Chromium just stalls. Slow pages made it likely, which is why it showed with D-061's pool queueing and on cold starts.

**Evidence:**

- **Workers blocked:** same build, harness and load, with service workers blocked in Playwright. 58 of 58 passed in 6.3 min, with more read queueing (up to 28) than in the failing run (24).
- **This change, workers allowed:** 60 of 60 passed, with no page response left unfinished.

**What changed:**

- **Online,** the worker stays out of page loads, and the browser loads them itself.
- **Offline** (`navigator.onLine` false), the worker answers a page load with the cached `/offline` page.
- **Unchanged:** hashed build assets and icons are still cache-first, and push still works as before. (Superseded by D-112: online, the worker answers nothing, build assets included.)
- **Tests:** `apps/web/src/sw.test.ts` pins the worker's behaviour. Journey S03 checks in a real browser that a page load is not answered by the worker; it fails on the old worker in both WebKit and Chromium. Journey S04 checks the offline side the same way: offline, the worker answers with the offline page at the page's own address; back online, the next load comes from the network.

**Trade-off:** when the device reports a connection but Nett cannot be reached (Nett is down, or a captive portal), the browser's own error page shows instead of "You are offline". Keeping "You are offline" for that case would put the worker back in every page load, which is the bug.

**Rollout:** a new worker takes over as soon as it is installed (`skipWaiting`, `clients.claim`), but the browser's own check for one is not enough (seen on a production build, with `sw.js` swapped under an installed old worker):

- **WebKit** checks after a page load, and the new worker answered loads from about a second after the deploy.
- **Chromium** holds its check back while the page keeps making requests. With a request every 300 ms (prefetches, soft navigations), the old worker still answered full page loads 20 s after the deploy; it went only after about 1.5 s with no requests.
- **So the registrar asks.** On a device that already has a worker, every page load calls `registration.update()` (`service-worker-registrar.tsx`). The old worker then answered only the first page load after the deploy, in both engines, with or without 20 s of requests.

## D-107 Delete account: one shared use-case, ordered so a stop never strands data

**Owner decision, 4 Dec 2026:** "…plus in-app account deletion on web if it's missing." It was missing: Supabase's cascade worked (`account-deletion.test.ts`), but no use-case or screen used it. Everything below is engineering, or a proposal marked for the owner.

**One use-case for both apps.** `accountDeletion.deleteAccount(sql, actor, ports, request)` (`packages/server/src/account-deletion.ts`) runs in Node and Deno, so the iPhone app's API can call the same thing.

- **Ports:** `storage`, the Storage REST settings with the secret key; `authAdmin.deleteUser`; `onStepError`, the adapter's log.
- **Request:** `confirmation`, what the person typed; `acquireTimeoutMs`, required, the wait for a free connection at every database step; `stepTimeoutMs`, required, how long each call to Storage or Auth may take; `now`.
- **No step can hang.** A silent connection must end in an answer the person can act on, never a request the platform kills with the error page, and never before step 4 has named the owner in the log. So every database step waits at most `acquireTimeoutMs`, and every call to Storage or Auth gets an `AbortSignal` that cancels its requests at `stepTimeoutMs` (`withinTime`, `deadline.ts`). The race answers at the deadline even when a port ignores the signal. Storage silent at step 2 is `stopped` at `files`; Auth silent at step 3 is a lost answer, which the existence check settles; a silent sweep is still `deleted`, with `lateFilesRemoved` null. The web gives each call 20 s.
- **Actors:** only a `web` actor (the web, or the iPhone app's session) or `system` may delete. A phone, an agent token or an OAuth client is refused, and the refusal is audited.

**The order.** Deleting spans the database, Storage and Auth, so it can't be one transaction. Each step is safe to repeat, and none leaves data that nobody can reach or ask about:

1. **Switch off every way in but the session.** One transaction as the owner, audited `account.delete`:
   - refuse anyone but the person, then a confirmation that isn't "delete my account" (`invalid_input`, by the sheet's own rule, `typed-confirmation.ts`), then the demo workspace;
   - revoke phones, agent tokens and OAuth grants;
   - delete web push subscriptions and iPhone push tokens.

   From here no SMS, agent or app adds data, and no alert goes out. A failure throws, and nothing changed. The one exception: when the account is already gone (another tab's deletion won the race after this request's session check), the step fails on its activity-log row, and the result is `already_deleted` after step 4's clean-up.

2. **Remove the stored files** under `<userId>/` (`removeOwnerObjects`, as Start over does). This goes first because a failure here still leaves an account the person can sign in to: a retry removes the rest. Deleting the account first would strand the files (statements!) with no one able to ask for them.
3. **Delete the auth user** through the Admin API, the system path, with no soft delete. Postgres cascades every row in one transaction: sessions, identities, passkeys, and all 35 owner tables, the activity log included. Every session ends there, so every browser is signed out by the session check (§8.1).
   - Auth's 404 counts as gone only when it says `user_not_found` (a deletion that won the race), so a wrong URL never reads as deleted.
   - Auth's answer is not the last word: it can be lost after Auth committed (a gateway timeout on the way back). The system path then asks whether the auth user still exists (`authUserExists`, `nett.auth_user_exists`), within the deadline:

     | Auth answered   | The check says       | Result                              |
     | --------------- | -------------------- | ----------------------------------- |
     | success         | gone                 | `deleted`                           |
     | success         | still there          | `stopped` at `account` (and logged) |
     | success         | can't answer in time | `deleted`: Auth's own answer stands |
     | failed, or lost | gone                 | `deleted`                           |
     | failed, or lost | still there          | `stopped` at `account`              |
     | failed, or lost | can't answer in time | `unconfirmed`, never "still here"   |

4. **Clean up after the account**, once it is gone. Best effort, because the account already is:
   - **Purge Supabase Auth's audit log** of the person (`purgeAuthAuditLog`, `nett.purge_auth_audit`). GoTrue writes every sign-in, sign-out and Admin API call to `auth.audit_log_entries` with the person's id, email and IP address, and nothing there references `auth.users`, so nothing cascades. The purge removes entries naming the user's id as the actor (their own events) or in `traits.user_id` (Admin API events about them, `user_deleted` included, which GoTrue writes in the delete's own transaction). The function refuses while the user exists, so whoever calls it can never erase a live account's trail. It refuses the nil id too, in the function and in `purgeAuthAuditLog`: GoTrue names it as the actor of every Admin API event (the secret key's service actor) and no user has it, so a purge for it would erase every account's Admin API trail. Shapes read from GoTrue v2.199's own rows (`auth-audit-kit.ts`).
   - **On production the table is empty**, and has never held a row: hosted Auth on this project keeps its events only in Supabase's Auth logs (about a day on the free plan), not in the database. The purge is the safeguard for when database audit logging is on (a local stack writes it, and a hosted setting could turn it on); on an empty table it costs a fraction of a millisecond. J26 checks it only where Auth's audit log holds the person's sign-ins, and otherwise says so in a test annotation, never passing silently. The privacy page claims no audit log in Nett's database. Auth's own configuration is unchanged: turning its database audit off would be a product decision of its own, not part of deletion.
   - **Sweep the files again.** An upload that started before step 3, such as an import in another tab, can land after step 2.
   - A failure in either is still `deleted`, with `authLogRemoved` or `lateFilesRemoved` null. The web logs the owner id (`account.delete.auth_log owner=<id>`, `account.delete.late_files owner=<id>`, and `account.delete.confirm owner=<id>` when the check failed) so an operator could finish by hand while the log lasts (about an hour on Vercel's Hobby plan). Nothing alerts anyone yet, so the scheduled clean-up (below; built as D-119) is what makes it reliable, and the privacy page says such leftovers can stay until then. The id is a random UUID; nothing else about the account is logged.

**Failure modes:**

| Ends at                      | What is gone                                                    | What is still there                                                | What the person sees                                                                        |
| ---------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| step 1 (throws)              | nothing                                                         | everything                                                         | "Nothing was deleted", the phrase refusal, or the demo refusal                              |
| `stopped` at `files`         | phones, agents, apps and alerts are off; some files may be gone | the account, sign-in, ledger, SMS and the remaining files          | "Your account isn't deleted yet… some of your files may already be gone… Try again"         |
| `stopped` at `account`       | phones, agents, apps and alerts are off; every file is gone     | the account, sign-in, ledger and SMS (checked)                     | the same, "your files are deleted"                                                          |
| `unconfirmed`                | phones, agents, apps and alerts are off; every file is gone     | unknown: the account, or nothing (Auth's audit log, if it went)    | "Nett couldn't confirm your account is deleted… Try again: if it did, you'll be signed out" |
| `deleted`, a clean-up failed | the account and every row                                       | Auth's audit entries, or an upload that landed during the deletion | done; the server log names the owner id for an operator                                     |
| `already_deleted`            | everything (another deletion did it)                            | nothing this call could reach                                      | done, as `deleted`: signed out, on `/account-deleted`                                       |

**Contract changes** (new or changed; none of it had shipped):

- `DeleteAccountResult` and `RevokedAccess` (`contracts-account.ts`): statuses `deleted`, `already_deleted`, `stopped`, `unconfirmed`; `authLogRemoved` on the first two.
- `deleteAccount(sql, actor, ports, request)` with `DeleteAccountRequest`; `DeleteAccountStep` adds `confirm` and `auth_log`.
- `AuthAdmin.deleteUser(userId, { signal }) → void`: resolves for a delete and for `user_not_found`, throws on anything else. `removeOwnerObjects(config, userId, { signal })` passes the signal to every Storage request.
- `deadline.ts`: `withinTime(work, ms, expired)`; `withinDeadline` (database) is built on it. `StepTimeoutError` (`account-deletion.ts`).
- `system.ts`: `authUserExists`, `purgeAuthAuditLog`; migration `20261204230000_account_deletion_auth.sql` (both functions security definer, `nett_app` and `service_role` only).
- `typed-confirmation.ts` (`matchesTypedPhrase`, `DELETE_ACCOUNT_PHRASE`, `isDeleteAccountConfirmation`), pure, so it can move to `@nett/core` with Start over's phrase, which lives in the web and in `packages/app-api/src/workspace.ts` for now.
- `withinDeadline` moved from the web's `lib/server/db.ts` to `packages/server/src/db.ts` (the web re-exports it).
- The audit actions `account.delete` and `account.delete_stopped`, with labels. On a deletion that completes, both go with the account.

**For the iPhone app** (its owner wires the route):

- Call `deleteAccount` with the app's actor, `confirmation` from the body (what the person typed), an `acquireTimeoutMs` and a `stepTimeoutMs` (well inside the function's own time limit).
- Map `invalid_input` to "Type delete my account to confirm", `stopped` to the same two messages, `unconfirmed` to the "couldn't confirm" one.
- On `deleted` and `already_deleted`, drop the keychain session. The app API's session check (D-090) refuses the old token from then on.

**Web:**

- Settings › Delete account sits after Start over and before Sign out. It lists everything that goes: every Start over list, wiped and kept, from `WORKSPACE_TABLES`.
- It is confirmed in the ConfirmSheet with the typed phrase "delete my account". Start over and Delete account share `TypedConfirmButton`. The sheet now hands its action what was typed (`ConfirmAction(typed)`), and both actions send that on, so the server checks what the person typed, not a constant.
- The action passes the typed text to the use-case, clears this browser's session cookies on `deleted` and `already_deleted` without asking Auth (`clearSessionCookies`: every session already went with the account, and a silent Auth must never turn a finished deletion into the error page), and redirects (replace) to the public `/account-deleted`, or to `/account-deleted/files-left` when the sweep after the account failed (`lateFilesRemoved` null), whose wording never says every file is gone. Both pages are static and say nothing about any account in particular.
- It doesn't go through `mutate`: the use-case spans several transactions and audits itself.
- **Its time limit is explicit:** Settings sets `maxDuration = 300` for its Server Actions. Delete account's worst case is about 105 s (a 15 s wait for a connection, 20 s each for Storage, Auth and the sweep, 15 s each for the check and the purge), plus query time. 300 s needs Fluid compute on Hobby, as the cron route already does.
- **Other tabs.** Two tabs of one browser share the cookies, so the deleting tab's sign-out signs the other out too. Its next page load goes to sign-in. Its next Server Action call used to get the proxy's 307, which made the browser post the action again to `/sign-in`, where Next forwarded it to the page owning the action, met the redirect again, and gave the action client a response it can't read: the error page. The proxy now answers a signed-out action call (`POST` with `Next-Action`) as Next answers an action that called `redirect()`: 200, `x-action-redirect: /sign-in?next=…;replace`, no Location. The client then loads sign-in as a whole page, and the action never runs (D-111). This leans on Next 16's action protocol (`server-action-reducer`): `proxy-signed-out.test.ts` pins the header and J26 the behaviour, so an upgrade that changes it fails loudly. Another browser, with its own session, ends at `/auth/session-ended` and then sign-in (the session check), as after Sign out everywhere.

**Not added (proposal):** a record that "an account was deleted". A row without the email can't show that a particular person's request was honoured, so it would not prove an erasure. A row with the email keeps personal data after erasure. The owner decides whether either is wanted.

**Follow-up: a scheduled clean-up** (built as D-119 for the files; the audit-log purge below is still not built). A file whose upload finishes after step 4's sweep (an import still uploading in another tab or device) is left in Storage under a `<userId>/` with no account, and no log names it. A scheduled job should find such folders (owner ids no longer in `auth.users`) and remove them. It must also:

- remove Start over's leftovers: a failed file clean-up after the iPhone app's Start over logs `app.reset_workspace_files` (and an activity-log row), and the web's logs `web.start_over.files`;
- purge Auth's audit entries of users no longer in `auth.users` whose purge never ran (an `unconfirmed` deletion, a request cut off after step 3), leaving the service actor's entries about live users alone.

Until it exists there is no durable record of what a deletion left: only the server log line, which lasts about an hour. A small system-side table for it was considered and not added now, because nothing would read it before the clean-up job exists. The privacy page says such leftovers can stay. D-119 now removes the late files and the Start over leftovers, and adds that table (`nett.storage_sweeps`), which its own runs write and an operator reads.

An alternative for the audit log: a trigger on `auth.users` delete that purges in the delete's own transaction, which no lost answer or cut-off can skip. Not taken: every write to Auth's tables stays in one module on the system path (`system.ts`), and a failing trigger would stop Auth's own delete.

**Checked on a local stack (GoTrue v2.199), not against production:** the Admin API's `user_not_found` body, and that `postgres`, which owns the purge function, may delete from `auth.audit_log_entries`.

## D-108 Draft Terms, Privacy and Support pages, marked as drafts until the owner approves them

**Owner decision, 4 Dec 2026 (verbatim):** "Also draft terms, privacy (PDPA Schedule V items, Resend US data disclosure) and support pages… Legal text is a draft for the owner's review, not final."

- **Public pages.** `/terms`, `/privacy` and `/support` are public (`isPublicPath`), so the proxy never sends them to sign-in.
- **The draft marker.** Each page opens with "Draft for review: not yet in effect", before its title, and an "In effect from [date, once approved]" line. Gaps the owner fills are visible placeholders (`[Owner legal name]`, `[contact email]`), never invented details.
- **Privacy.** It answers every Schedule V item 1 point, and item 4 (data obtained through the person's bank), under the amended Act. It names Supabase (Mumbai, `ap-south-1`, which also sends the sign-in emails through Supabase Auth's built-in email service) and Vercel (Mumbai functions, worldwide edge) as processors, and the push services as recipients. It discloses the transfer out of Sri Lanka under s. 26 as replaced by Act No. 22 of 2025. The research, the section-by-section mapping and what is unsure are in [`docs/legal/pdpa.md`](legal/pdpa.md).
- **Claims.** The pages claim only what the code and the services do today: OTPs dropped, tokens hashed, RLS, five-minute file links, the session check. Encryption at rest is not claimed. What isn't verified is a visible placeholder.
- **Amended, 4 Dec 2026: every sentence true of the running service.** The page is public, so it may claim only what the code and the services do now.
  - **Sign-in email is Supabase's.** It goes through Supabase Auth's built-in mailer (the free tier, D-036). Resend comes with the move to Nett's own domain; it is named in the page's source as a TODO, not on the page, until it sends. Where Supabase's mailer processes email isn't stated: it isn't verified.
  - **IP address and user agent are processed:** Supabase Auth keeps them with each session and logs every sign-in event in Supabase's Auth logs; Supabase's and Vercel's request logs hold them; Nett keeps a push subscription's user agent. "What Nett keeps" says so.
  - **Retention, with numbers for the current plans:** Supabase logs a day (free tier), Vercel runtime logs an hour (Hobby), and no managed backups on Supabase's free tier.
  - **After deletion, what is left for a while is listed:** request logs (a day, an hour), the account id in a log when deleting the account or removing files after Start over fails, and a file still uploading during the deletion (until the scheduled clean-up, D-107's follow-up, exists). Nett's database keeps no long-term Auth audit log on production; if it ever does, deletion removes the person's entries (D-107).
  - **Sign out is described as it is,** checked against Auth (GoTrue v2.199, `scripts/auth/check-oauth-token-shape.ts` asserts it): Supabase's global sign-out ends the person's sign-ins in every browser and on the iPhone app, and a connected app's session too. Auth then refuses the app's token (`session_not_found`) and its refresh (`refresh_token_not_found`). Nett's MCP checks the token's signature and Nett's own grant, not the session, so the access token the app holds works until it expires (an hour). (Changed by D-118: MCP now checks the session too, so that token stops working at once.) Sign out doesn't revoke phones, agent tokens or the connection itself, which stays listed in Settings.
  - **Supabase's Auth logs are named for what they hold:** every sign-in, sign-out and session renewal with IP address, user agent, email address and account id, for a day, and the deletion event itself (account id and email) for up to a day after the purge.
  - **Tokens are not "only a hash":** a token row also keeps its first 12 characters for display (the type plus 3 random characters), its name, and its dates.
  - **OpenAI is not named** until AI questions ship; the page's source carries the TODO.
  - `legal-pages.test.tsx` pins these: no Resend or OpenAI on the page, IP address and user agent named, no "nothing kept", no "signing out ends it everywhere".
- **Links (proposal).**
  - Sign-in, Settings (after Sign out), `/account-deleted` and each legal page end with "Help and support · Privacy · Terms" (`LegalLinks`).
  - Settings › Delete account links to `/privacy#deletion`.
- **Every word is draft wording** for the owner, and counsel should review the legal text. "Nett" is capitalised in every new sentence.

## D-070 Undo voids an entry just made, and refuses once anything touched it

The owner kept the iPhone app's "Undo that voids" for Add, Count cash and Settle up, and asked for it on the web too (morning walkthrough, 4 Dec). The app voids through `POST /v1/transactions/:id/void`. The web had no Undo for these, and no void at all.

**What Undo does.** `entries.undoEntry` voids the entry through the existing void path (`voidEntry`: state `void` with a reason, its open questions superseded, `afterPosted`). The entry stays in history as void, and nothing is deleted. The reasons are the app's, one per flow (`UNDO_REASONS`):

- Add: "added by mistake";
- Count cash: "Cash count undone". Only the gap the count posted is voided; the count itself stays in `cash_counts`;
- Settle up: "Settlement undone".

The web audits it once, as `web.void_transaction` with `{ undo: <flow> }`.

**It refuses safely, which a bare void does not.** The write's Server Action reads the entry's version (`entries.entryVersion`) in the same transaction as the write, after the receipt photo when there is one, and the client keeps it with the Undo. Undo locks the transaction row, then the count lock of any cash place the entry moves money on, recomputes the version and refuses (`conflict`, `detail.refusal`, words for people in the message) when:

- `already_void`: it was voided some other way meanwhile;
- `statement`: a statement confirms it;
- `bank_message`: an SMS or statement row was matched to it. Voiding would drop the bank's own record of the payment, because that SMS can never be ingested again (its fingerprint is taken). An SMS a bank feed hold settled into the entry because of the entry itself is not one: voiding gives it back to held (D-128);
- `linked`: another payment is linked to it;
- `counted_since`: its cash place was counted again, so the later count's gap assumed this entry;
- `changed`: anything else moved (an edit, an answered question, a re-file, another photo).

The version is two SHA-256 hashes: the entry (row, lines, evidence, links, questions) and its cash places' number of counts. It is not a time window, which would still void an entry that changed inside it, and it needs no migration. A second Undo of the entry it already voided changes nothing and says it is undone, so a retry after a lost answer is safe.

**The flow is the server's, not the client's choice.** A version is issued for the flow that made the entry (the flow is hashed in), so a ticket used under another flow is refused (`invalid_input`, "this Undo was issued for settle, not add") instead of stamping a settlement "added by mistake". The flow must also fit the entry: Count cash undoes only a count's gap, and Settle up only a settlement. Add makes settlements too, when a person owes all of it, which is why the kind alone cannot tell the two apart.

**Locks: nothing slips between the check and the void.** Undo locks the transaction row (`for update`), then the cash-count lock of each cash place the entry moves money on, and only then compares. Every writer that could change the entry goes through one of those locks first.

The order every path takes, by lock (each checked against the code):

| Path             | Locks, in this order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Undo             | the transaction (`for update`); the cash-count lock of its cash places, sorted; then it writes the transaction and its questions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Edit             | a classify edit: the lines it replaces (deleted and re-inserted, `reclassify`), then the transaction row (its UPDATE), then its questions. Any other edit: the transaction row, then its questions                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Answer           | a savings answer first takes the plan's savings accounts' posting locks, in id order; a question that names a duplicate, the posting locks of the accounts its payment's settled bank messages are on, in id order (D-134); then the question's transaction (`for no key update`); the question (`for update`), re-read under it. Voiding a duplicate then only tries each message's account posting lock, never waiting for it; once it holds one, it locks the kept payment (`for no key update`), once, and reads it again under that lock before moving a message to it. Then, by kind: a route answer re-runs ingest for each SMS waiting on that card, one by one, each locking its own candidates as SMS ingest does; a cash-count answer takes the wallet's cash-count lock; a rule it saves files other waiting payments read without a lock (`rules.ts`), each by its lines, then its transaction, then its questions |
| Group answer     | the members' transactions, in id order; the members' questions, in id order; then as an answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| SMS ingest       | the (sender, text) lock; its bank or card account's posting lock; the one feed posting it would join (`for no key update`), decided again after the wait; the join candidates' transactions (`for no key update`, in id order); then its writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Statement import | the account's posting lock (the import lock); the match candidates' transactions (`for no key update`, in id order); then its writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Feed apply       | the access-revocation lock; the account's posting lock; the account, Unassigned payment, Uncategorised and Unidentified rows (`for update nowait`); the candidate lines (`for share nowait`); then its writes. A NOWAIT that finds a row taken is a conflict: preview again                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Manual entry     | the posting lock of each bank or card account it moves money on, in id order (a transfer takes both before reading either); the bank feed read, without row locks (a match refuses the add, so it never joins or locks a posting); then its writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Receipt          | its bank or card account's posting lock, when it names one; the join candidates' transactions (`for no key update`); then its writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Savings confirm  | the plan's bank and card accounts' posting locks, in id order (from a question, before its transaction, as in Answer); the cycle (`for update`); the bank feed read, without row locks; then its writes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Cash count       | the wallet's cash-count lock; inserts; then (Count cash) the open "How much cash?" question it answers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Any of them      | the owner's pay-cycle lock, last if at all (`detectPaydays`), with nothing waited on after it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

- **A transaction before its questions.** Answers used to lock the question first and then park on its transaction. Since the candidate lock, an SMS waiting on a later candidate already held the entry being answered, then rekeyed that question: a deadlock, and Postgres aborted the SMS. Answers now lock the transaction first, and the question is re-read under that lock, on every answer path (web, MCP `resolve_question` and `resolve_group`, the app API).
- **Candidates: locked first, read after the wait.** `loadPendingLines` locks the candidates in one statement and reads their lines in the next. Read in the locking statement, the lines and the "still unclassified" flag came from before the wait: an import that waited on the user filing an entry filed it again, over the user's choice, by rule. The lock is `no key update`: it still excludes Undo's `for update` and every edit's UPDATE, but not the key-share locks other inserts' foreign keys take.
- **Only what can be matched.** An import locks the place's pending lines and only the Unassigned lines its rows could match (`unassignedReach`: same currency, an amount within 10 % of a row's, a date in a row's window). A property test holds it to `matchEstimates`, and a DB test holds the SQL filter to the core predicate. So a card's SMS no longer waits for an import of another account over a receipt neither can take.
- **Undo and the SMS or import.** Whichever commits first, the other sees it: Undo waits, then refuses as `bank_message` or `statement`; or the SMS or import waits, drops the voided row on the read-committed re-check, and posts the payment as its own entry.
- **Undo cannot cycle with an SMS, an import or a count.** Undo never takes the SMS-text or import locks; SMS ingest and imports never take a cash-count lock; a count never locks an existing transaction.

**Cycles that remain.** The table is not one global order: these pairs can still take two locks the other way round. Postgres then aborts one of the two transactions, which rolls back whole, so nothing is half-written and no data is lost beyond what is said below. A follow-up fixes them. The reviewer's tests that fail by design (`route-answer-lock-order` #1 and `cash-count-lock-order` on `review/parity-entries-3`) are its spec.

1. **A rule an answer saves, against an SMS or an import.** The rule files other waiting payments from a snapshot read without a lock, in snapshot order, not id order (`rules.ts`, `replaceCounter`). An SMS or import holding some of them meets it the other way round.
2. **A route answer, against a card SMS** (new with the candidate lock). Answering "Which account is this?" re-runs ingest for each SMS waiting on that card (`route-answer.ts`). Each run locks its own candidates in id order, but not all of them together. A card SMS whose window spans the same Unassigned entries locks them the other way round.
3. **A classify edit, against an SMS or an import.** The edit rewrites the lines before it updates the transaction row. An SMS or import holding that transaction (`no key update`) then writes its lines.
4. **A cash-count answer, against Count cash** (older than this branch). The answer locks the question, then the wallet's cash-count lock. Count cash takes the cash-count lock, then the same open question.
5. **A duplicate's answer, against the category worker or a group answer** (D-134). When a bank message had settled into the voided payment and its account's lock attempt succeeds, the answer holds the voided payment's row, then waits for the kept payment's. The category worker and group answers lock several transactions in id order with no posting lock, so one holding the kept payment while waiting for the voided one, when the kept one sorts first, meets it the other way round. Both payments must be in the same category batch or question group while the answer runs. The fix is for the answer to lock the voided and kept payments together, in id order, after its posting locks.

What each side sees when Postgres aborts it:

- **An SMS:** ingest runs it once more after a 50–250 ms jittered pause (`audited` with `retryTransientOnce`, ingest only; idempotent by fingerprint, delivery id and same-text dedupe; the Shortcut never retries). The audit row says `retried: 1`, a count with no text. `route-answer-lock-order` shows the retry landing it after a real deadlock. A second abort of the same SMS is a 500, never a third try, and that alert is lost.
- **An answer, an edit, a count or an import:** the client's error for a failed write. Nothing was saved, and doing it again works.
- **The category worker:** its lease lapses and the recovery pass takes it again; if the abort hit applying the model's answer, those payments' questions stay for the person, as after an outage.

**On the web.** Each Undo is the existing toast (10 s, D-055; sonner shows three at once, each with its own timer). A refusal says why, with View; a passing failure offers Try again; success says "Undone".

**Not changed.** The app still voids through `/void`, so it does not refuse these cases. Moving it to the same use-case is a change for the app API (#28).

## D-071 What the person records by hand is dated today or earlier, in their own time zone

The iPhone app's Add and Settle up never offer a future day (parity, 4 Dec). The server took any date, so an agent or a stale client could post a payment into next week, where it would count in a cycle that has not started.

`entries.addTransaction` and `entries.settlePerson` now refuse a date after today in the **owner's** time zone (`pastEntryDate`: `invalid_input`, "the date can't be in the future"), as `updateProfile` already does for Track from. Without a date they take today in that zone, as before. The server's own date is never the reference: at 20:00 UTC on 2 Dec it is already 3 Dec in Colombo (allowed), and at 05:00 UTC it is still 1 Dec in Los Angeles (2 Dec refused).

The web takes "today" from the server (`viewer.today`: the server's clock in the owner's zone), never the device's, so a phone or laptop whose clock is off can neither default to tomorrow nor block today. The Add sheet reads it with its lists each time it opens, and Settle up asks again when it opens (`ownerTodayAction`, keeping the page's day if it cannot), so a tab left open overnight offers the new day. A refused future day says "The date can't be in the future." (the app's words; the server marks it `detail: { field: 'date', reason: 'future' }`). Receipts are unchanged: an agent's extracted date is not checked here.

## D-072 Add has the iPhone app's fields; the one-line amount stays

Parity (owner, 4 Dec). The web's Add had one line ("850 lunch"), Paid from (Cash), Category with "Ask me later", and a receipt photo; spends only, always in rupees. The app's Spend and Money in add a direction, a place for money in, an income source, a date, a person and a project. The web now has them all, in its own controls:

- **Spend or Money in** (the `Segmented` control). Money in has no default place: "Paid into" must be picked ("Pick where the money went in."), and "From" lists income sources with "Ask me later" first.
- **Places by direction.** Spend: cash, banks, cards and wallets; money in: banks, cash and wallets. Never an investment place, which the server refuses (the old Add offered them and failed after the tap). The amount is read in the chosen place's currency (it was always rupees).
- **Date**, the shared `DatePicker`, up to today (D-071).
- **Optional:** a person, who "owes you all of it" or, with "Split it equally with <name>", "You and <name> each pay half." (the server's split with weights 1 and 1; your share needs a category, and the odd cent stays with it, as `allocate` gives the owner the leftover); for money in, "<name> paid you back." And a project, offered when one is active.
- **The button names the outcome:** "Add Rs 850.00 spend", "Add Rs 2,000.00 money in". An amount with no words is saved as "Payment" or "Money in", and the toast leaves the words out ("Added Rs 850.00").

The one-line "850 lunch" field stays: the brief was to add what is missing, and presentation stays native to each. The rules live in `lib/entries/entry-form.ts` (pure, unit-tested).

## D-073 Settle up takes a day and a note, offers only the settled currency's places, and names its outcome

Parity (owner, 4 Dec). The web's Settle up had Who paid, the amount, and a place from every money place, with "Record settlement". The server already took a date and a note; the web never sent them. Now, as in the app:

- **Places in the settled currency only**, the cash wallet first (the app's default). A line on a money place is in its currency, so the server refused every other one after the tap; investment places, which it also refuses, are left out.
- **Date**, the shared `DatePicker`, up to today in the owner's time zone by the server's clock (D-071), asked again each time the sheet opens.
- **Note (optional)**, kept trimmed, at most 500 characters (what the server stores).
- **The button names the outcome:** "Record Rs 2,000.00 from Ama" / "… to Ama"; "Record settlement" until an amount is typed.
- **Each opening starts from what is owed now.** The sheet kept its first amount while the page refreshed under it, so a second settlement showed one amount in the field and sent another.

Undo is D-070's ("Settlement undone"). A person owed in two currencies still shows only the first (unchanged; the app shows one standing per currency).

## D-113 A confirmation can say where focus goes after it

**Found at the release gate** (run 9, J23 desktop): after Undo rule, the result row ("Rule removed. 1 transaction is back in Questions.") rendered, but focus sat on `<body>` for 15 s. It passes on a fast machine and in CI.

**The race:**

- The result row focused itself as soon as the undo reported, while the ConfirmSheet was still open or closing.
- The sheet's close (`useSheetFocus`) then returned focus to the control that opened it, the rule's Undo rule button, because it was still on the page: the list refresh that removes it hadn't landed yet.
- The refresh then removed the button, and focus fell to `<body>`.
- While the sheet is open, its focus trap (Radix `FocusScope`) takes back any focus that moves outside it, so focusing the row before the sheet closes can't work at all.

**What changed:**

- `ConfirmSheet`'s `onConfirm` may now settle with an element. That element takes focus once the sheet has closed, instead of the opener.
- Settling with nothing returns focus to the opener, as before: Cancel, Escape, and a failed action whose control is still there.
- `useSheetFocus.focusOnClose(target)` does the work. While the sheet is open, the target replaces the remembered opener. If the sheet has already gone (its row left the page before the action settled), the target is focused at once.
- Undo rule settles with the result row, which no longer focuses itself.

**Other confirmations whose opener leaves after a confirm:** Settings' Revoke and Disconnect, Plan's This payday, and Void. Nothing of theirs gets focus stolen: they have no result to focus, so focus falls to `<body>` once the row goes. Giving them a target is a separate choice (proposed, not done; done in D-115).

## D-090 The app API refuses a token whose session has ended

**Found 4 Dec 2026.** The app API verified an access token's signature and claims, but never asked whether its Supabase Auth session still existed. An access token outlives its session by up to an hour (3,600 s), so after Sign out everywhere, a session reaching its `not_after`, or account deletion, the app's token kept working: an empty ledger and 500s on writes instead of a clean 401. The web has asked `nett.session_is_active` on every request since D-046 was hardened.

- **The check.** After the token and its claims pass, the handler asks `nett.session_is_active` (through `sessionIsActive` in `packages/server/src/system.ts`) about the token's `session_id`, on every request, uncached. That's one indexed query on the existing pool, and it's the first database query of the request (`packages/app-api/src/session.ts`).
- **Order.** Verify the token → its claims (never an OAuth client) → the session is live → the feature switch → rate limit → body. So an ended session is refused before anything is counted, audited or read.
- **Fail closed, never destructively,** as the web's `sessionCheck`:
  - A token naming no session, a session id that isn't a UUID, or a session that has ended is **401 `unauthorized`** ("Your session has ended. Sign in again.", `WWW-Authenticate: Bearer`). The app refreshes, the refresh fails for an ended session, and the app signs out.
  - When the database can't answer, the result is unknown: **503 `unavailable`** with `Retry-After: 5`, logged, never a 401. An outage never signs the app out, the same rule as a key-set outage (D-059). (Hardened in D-118: the 8 s deadline races the query, so a database that goes silent mid-query also gets the 503 in time; a bare abort signal didn't.)
- **The session id is its own field** (a follow-up to D-111). `authenticateApp` returns `sessionId` next to the actor (`appSignIn`, from `signInClaims`), and the liveness check reads only that. The audit actor's `id` still carries the same session id, but nothing reads the session from it, so changing the audit log can never sign everyone out.
- **Not done (done in D-118):** `nett.session_is_active` checks that the session exists and is before `not_after`. It doesn't check that the session belongs to the token's `sub`, here or on the web. Only GoTrue can sign a token, and it signs `sub` and `session_id` together, so a mismatch needs a forged signature. Binding the two would mean a change to the shared function (web-owned). D-118 binds it: the app API now asks `nett.sign_in_session_is_active` with the token's `sub`.

## D-100 No ComBank ePassbook link: statement import stays the authoritative path

**Owner decision, 4 Dec 2026** (after research 06): Nett will not connect to Commercial Bank's ePassbook.

**Why:**

- **Unofficial.** ePassbook's interface is a private API with no public documentation, terms or support for third parties. It can change or close at any time, and Nett's balances would then break without warning.
- **Unsafe as built.** Using it would mean turning TLS certificate verification off, which leaves the connection open to interception. That's unacceptable for bank credentials and balances.
- **Against the bank's terms.** Signing in needs the customer's NIC and internet banking credentials (IAC). Sharing those with a third party breaks the bank's terms, and it would make Nett hold the keys to the owner's bank, against the standing rule: no bank logins, no scraping, no storing credentials or OTPs.

**What stays:**

- Statement import (CSV/XLSX) is the authoritative path to "Verified to the cent".
- Bank SMS, forwarded by the iOS Shortcut or the iPhone app, gives the estimate in between.

**Out of the product, completely** (owner clarification, 4 Dec):

- This repository and its build sessions contain no ePassbook dependency, no NIC/IAC handling, no onboarding UI for it, and no access to any bank endpoint.
- Any personal automation the owner runs against his own bank lives outside this repository and adds no product scope.

**Revisit** only if the bank publishes an official, documented API with consent-based access.

## D-110 Change category: never on a cash-count gap, and Undo never removes a rule it didn't create

**Owner answers, 4 Dec 2026**, to two questions: what Change category does to a cash-count gap, and what Undo does when the rule already existed. These apply to "Change category" on the iPhone app (app API `refile`, PR #28) and on the web when it gets the same action (parity).

**Cash-count gaps are refused:**

- A cash count's gap, the difference filed under "Cash, untracked", can't be changed through Change category.
- Change category is refused (409) and isn't offered there, so no `CASH UNTRACKED` merchant rule is ever saved.
- This is the first-build behaviour. The cash-count adjustment itself stays exactly as it is: counting cash still records its gap.

**Undo when the rule already existed:**

- Change category saves a rule. If the owner already had an identical active rule, and it's the one that files this payment, that rule is reused (`created: false`) instead of a twin being saved.
- Undo then files the payment back and keeps the rule. The announcement reads **"Filed back under X · the rule stays"**, where X is the category the payment had before.
- When Change category created the rule (`created: true`), Undo removes that rule first, as before.
- Either way, Undo never reverses more than the change did.
- Related refusals stay: Change category works only on a payment filed under exactly one plain category. Splits, money for a person, transfers, income and currency exchange are refused, with the preview and the save giving the same answer.

## D-075 Web parity P2: the web takes the iPhone app's Plan, Rules and Settings behaviour

The owner's rule (4 Dec): the web and the iPhone app have the same settings and features, presentation native to each. The owner reviewed three of the app's proposed rows ("web too": token expiry, Plan editing, the Undone rules section); passkey rename and Plan's "This payday" follow the rule. The app's behaviour (`docs/ios/DECISIONS-FOR-OWNER.md`, the Swift views, `packages/app-api`) is the spec. No migration and no new use-case: each write goes through the use-case the app API calls (`access.createAgentToken`, `planning.setPlan`, `review.undoRule`, GoTrue's passkey endpoint), as a Server Action through `mutate` (`web.<action>` in the audit log).

- **Agent token expiry.** "Expires": Never (the web's default, as before), After 30 days, After 90 days, After a year (`expiresInDays`, which the server already enforced). The list says "Expires 3 Jan." or "Expired." Its dates, "Last used" too, are now the owner's calendar day, not the UTC date.
- **Plan editing.** Income, goals, projects and shared bills get Edit <name>; Payday and savings gets Add income; a project's status is Active, Done or Archived; a goal can have a target date. An edit sends what the app sends: the row's id, null for a cleared field, and a shared bill's paying account and on-switch (the engine's upsert resets them when left out). A bill's shares keep their order, and a share for someone the form does not list (archived since: the picker leaves archived people out, the engine still splits to them) goes back unchanged, so renaming the bill does not change who owes what (the app drops them, `PlanDrafts.swift`). A share over 99, which only an agent can set, keeps Save off and says "Shares are whole numbers from 0 to 99.", as the app does. Buttons use the app's words: "Add <name>", "Save <name>" for an income, "Save changes". Savings, reserved and cap keep the web's labels: the app's outcome-named versions are a separate proposed row.
- **A fixed goal drops its units** (a fix found here). Switching a per-unit goal to a fixed one kept its unit label, price and quantity, so the list still showed "2.5 perch" and the next edit, on the web and in the app, reopened it as per-unit (`GoalView` has no mode; readers infer it from those fields). `mergeTarget` now clears them for a fixed goal, and `goalView` reports none for a fixed goal, so rows stored with units before this (switched from per-unit, or sent units by an agent) open as fixed too and an untouched Save keeps their target. The rows still hold the stale units: a backfill, then a check that a fixed goal has none, is proposed, not done.
- **Rules.** Undone rules are listed apart, muted ("Undone 30 Oct", no actions), not hidden. After Undo a row above the list gives the server's count and "Go to Questions" instead of a toast. It is a live region and takes focus, because the undone rule's button leaves the list.
- **Passkey rename.** Rename on each passkey: a sheet with the name (up to 120 characters, GoTrue's limit) and Save, sent through supabase-js `auth.passkey.update`. GoTrue keeps passkeys, so there is no Nett DB path or audit row for it (removal has none either).
- **This payday.** While the current cycle proposes savings, Plan shows the app's sentence, "Move Rs 50,000.00 to Sampath savings" and "Skip this payday". Neither can be undone, so each goes through the ConfirmSheet, destructive as in the app (`set_plan` `savings_decision`, which also closes the payday question).
- **Removing a cap offers Undo** (10 s, re-sets the same cap) instead of the confirmation sheet the web had, as the app does. The rule a write must meet is "undoable or confirmed first", so it no longer asks first.

**Proposed, for the owner** (no precedent in either app): the toast "Passkey renamed"; "Cap saved" after a cap's Undo; the This payday sheet titles as questions ("Move Rs 50,000.00 to Sampath savings?"); a cap's Undo replacing, not joining, its confirmation.

**Cost.** Plan reads Safe to spend once more per load, after the page's other reads (shared with Home's per-request cache). The e2e journeys J21 to J25 are written but not run here (no full local stack on this machine at the time); they run at the release gate.

## D-111 A web session is a person's own sign-in, never an OAuth client's token

**Pre-existing and live (high).** Found while reviewing account deletion on 4 Dec 2026, and fixed on its own branch.

**The hole.** The web's session check (`getClaims`, then `nett.session_is_active`) took any token signed with the project's keys whose session row was live. Supabase Auth's OAuth 2.1 server (D-015) signs an MCP client's access token with those same keys, issuer, `aud` and `role`, and backs it with a live `auth.sessions` row.

So a connected agent app, even one granted only `read`, could put its access token in the `sb-…-auth-token` cookie and act as the person on the web. It could run every Server Action, including:

- granting itself `read_write` (`recordGrantAction`, the consent page's action);
- minting a personal access token;
- Delete account, once that ships.

MCP and the app API already refused these tokens; only the web didn't.

**Confirmed with a real token**, on the local stack (GoTrue v2.199.0, OAuth server on). A synthetic user and a dynamically registered public client went through the authorization code flow with PKCE, and both were deleted afterwards. Compared with the same user's password sign-in:

- **Only three claims differ:** `client_id` (the client's id), `scope` (`openid email`), and `amr[0].method` (`oauth_provider/authorization_code` instead of `password`).
- **Everything else is the same:** key id, `alg`, `iss`, `aud`, `role` and `is_anonymous: false`.
- **Its session is a real, live row:** its own `auth.sessions` row, with `oauth_client_id` and `scopes` set, and `nett.session_is_active` says true.
- **`getClaims` accepts it** through the cookie.
- **The `id_token` is accepted too.** The same token response's `id_token` is signed with the project key and `getClaims` accepts it. Its `aud` is the client, it carries `client_id`, and it has no `role` and no `session_id`.

**How Auth itself treats these tokens:**

- The normal refresh (`/token?grant_type=refresh_token`, the proxy's) refuses an OAuth refresh token: `400 invalid_client`. A client's session therefore never yields a token without `client_id`.
- `/oauth/token` refreshes keep `client_id`.
- `/logout` and Auth's own consent endpoints (`/oauth/authorizations/…`) refuse a client's token (`403 no_authorization`), but `/user` answers for it. So Nett's own consent action, `recordGrantAction`, was the open door for a client to raise its own scope.
- **A client can't turn its token into a sign-in.** Nett uses Auth's own passkeys. If a client's token could set a password or register a passkey, the client would get an ordinary sign-in that no claims check could tell apart. Auth refuses a client's token with `403 no_authorization` on:
  - `PUT /user` (password, email, metadata);
  - passkey registration;
  - `/factors`;
  - identity linking;
  - `/reauthenticate`;
  - `/logout`.

  The person's own token may start a passkey registration (GoTrue v2.199.0). **This fix depends on those refusals**, and hosted Auth upgrades on Supabase's schedule, not ours. The probe script below asserts each one.

**The fix: one claims check**, `signInClaims` in `packages/server/src/platform/sign-in-claims.ts`. It's pure and runs on Node and Deno.

It refuses, in this order:

- a `sub` that is not a UUID (`invalid`);
- any `client_id` claim, whatever its value;
- an anonymous user;
- a role other than `authenticated`;
- an audience without `authenticated`.

Everything after the first is `not_sign_in`.

It's used by:

- **The web's `sessionCheck`.** This covers every page and every Server Action (`mutate` and `load` reach `requireUser` through `getViewer`), and the route handlers and the shell (`getSessionUser`). A refused token is signed out, without asking the database.
- **The proxy.** An OAuth cookie is sent to `/sign-in` like no cookie, and `/sign-in` is no longer bounced home, so there's no loop.
- **The email-link Continue** (`/auth/continue/session`). Auth's `/user` answers for a client's token there. Until now only the `amr` check and Auth's `/logout` refusal stood between it and a fresh full session.
- **The app API's `actorFromClaims`.** Its behaviour is unchanged: same refusals, same order, same messages. jose already enforces the audience. Only one unit test, which calls `actorFromClaims` directly, gained the `aud` every verified token has.

MCP doesn't use it. MCP takes the opposite credential (an OAuth client's token with a Nett grant, or a PAT).

**Signed out, not ended.** A browser holding a client's token goes to `/sign-in`, keeping its cookies until the person signs in. `/auth/session-ended` clears the cookie: supabase-js removes the local session before it calls `/logout`, and Auth's 403 is ignored. The client's grant session is never ended by the web.

**Tests:**

- unit tests for `signInClaims`, on the recorded claim shapes (`packages/server/test/support/sign-in-tokens.ts`), including a property over every `client_id` value;
- `session-oauth.test.ts`, which reproduces the hole with a client's token;
- `sessionCheck` refusing without a database query;
- the real Server Actions (`recordGrantAction`, `createAgentTokenAction`, a `load` read) and the real proxy, each given an ES256-signed cookie that real `getClaims` verifies (`apps/web/src/lib/testing/session-cookies.ts`);
- the Continue route.

An automated test against a real OAuth server isn't possible here: the DB tests and CI use bare Postgres without GoTrue. Instead, `scripts/auth/check-oauth-token-shape.ts` re-confirms the facts above against the local stack. It covers the claim shapes, the refreshes and each refusal listed above, with the person's own passkey registration as the control.

**Run it after every Supabase CLI upgrade** (the CLI pins the local Auth version). It checks the nearest Auth version we can run, not production.

It mints real tokens for a synthetic user and client and deletes them, and fails if either delete fails. Auth keeps each deleted client's row marked deleted, which is accepted: the script has Auth API access only, and `bun run db:reset` clears the rows. It exits 1 when a fact no longer holds.

**Not done:**

- **Refusing OAuth sessions in `nett.session_is_active`** (`oauth_client_id is null`) as a second layer. **Done in D-118,** as recommended below: `nett.sign_in_session_is_active` binds the session to `sub` and requires `oauth_client_id is null`, the fixture carries the column, and the probe asserts it. Auth never gives a client's session a token without `client_id`. On its own it would catch only a GoTrue bug that drops `client_id` on refresh, which the probe already pins. And because the function is plpgsql naming a GoTrue column, a hosted rename would turn every web session "unknown" (the web goes down).
  - **Recommendation:** if the owner wants the depth, add it to the planned overload that binds the session to `sub`, as one migration and one query (session id, user id, and `oauth_client_id is null`).
  - That change would add the column to `packages/server/test/db/fixtures/gotrue-sessions.sql`, and have the probe assert the column exists, as the early warning. The column is present on v2.199.0.
- **Logging a client's token seen as a web cookie.** It's a strong sign of a misbehaving client. It's optional, and the owner's call.
- **Direct use of a client's token against Supabase's own APIs.** PostgREST exposes only `public` and `graphql_public`, which hold nothing of Nett's (D-002). Storage has no `storage.objects` policies for signed-in users. That left the web as the only door into Nett's data.

## D-112 The service worker never answers a request while online

Supersedes D-062's "hashed build assets and icons are still cache-first".

**The failure** (P2 release gate on main `d77e274`): J8 failed on mobile WebKit. `gotoApp` waited 30 s for `html[data-hydrated="true"]`, which never came. The trace:

1. A fresh context. `/auth/continue` registers `/sw.js`, which installs, precaches, `skipWaiting`s and `clients.claim()`s.
2. Continue lands on `/`. The registrar sees an active worker and calls `registration.update()`.
3. The test's `goto('/')` starts a new load. Its main chunk, `/_next/static/chunks/1xo-….js`, goes through the worker's cache-first handler. On a miss, that's `fetch(request)` relayed through the worker.
4. WebKit reports "Service Worker context closed", then "Cannot load", then "Failed to load resource". The chunk never arrives, React never hydrates, and the page's buttons are dead.

It's D-062's failure for a chunk instead of a page. The intermittent "J7 mobile /settings stall under load" was very likely the same. iOS stops service workers aggressively, so a PWA user can hit it too.

**The cache also grew forever.** Every hashed chunk of every deploy stayed on the device until `VERSION` changed.

**The worker isn't needed online.** Production serves `/_next/static/*` with `cache-control: public, max-age=31536000, immutable`, so the browser's HTTP cache already gives cache-first, with no worker.

**What changed** (`apps/web/public/sw.js`, `VERSION` `nett-sw-2`):

- **Online** (`navigator.onLine`), the fetch handler returns at once for every request: pages, build assets, icons, data. Nothing is relayed, so a stopped worker can't take a response with it.
- **Offline,** a page load gets the saved `/offline` page (as in D-062). A same-origin `/_next/static/*` or `/icons/*` request gets the saved copy, or else the network, which fails offline as it would without a worker.
- **Install saves an offline snapshot that fits together:**
  - It loads `/offline` past the HTTP cache (`cache: 'no-cache'`), so the assets it names are the live build's.
  - It reads the same-origin `/_next/static/…` URLs in its HTML (`offlineAssetUrls`): script and stylesheet links, preloads and fonts, and the client chunks its inline RSC payload lists. It saves them with the page and the two notification icons.
  - All or nothing (`cache.addAll`): any failure fails the install, and the registrar's update on the next page load tries again. A page that names no asset still installs. A failed or redirected `/offline` fails the install, because a redirected response can't answer a page load.
  - Saved responses that aren't part of the new snapshot are deleted, so the cache holds exactly one snapshot, even when a changed `sw.js` installs again under the same `VERSION`.
- **Storage:** activation deletes every other cache, matched by exact name. The old ever-growing `nett-sw-1-static` goes on the first activation.
- **`/icon.svg` is no longer saved.** The page asks for it with a hash query, so the saved copy never matched and was never served.

**Tests:**

- `apps/web/src/sw.test.ts` covers the online and offline answers, install's snapshot, its parsing (absolute and relative URLs, other origins, query strings, `&amp;`, duplicates, look-alike paths, no matches) and failures, and activation. 13 of its 26 tests fail on the old worker.
- A failing worker test used to crash Vitest instead of being reported: the evaluated script was named after the page URL, `/`, and Vitest read that folder as a source map (EISDIR). The test window now has the worker's own URL, `/sw.js`.
- S03 also checks that once the worker controls the page, no `/_next/static` response of a full page load comes from the worker.
- S04 checks offline that the page is styled by the app's CSS and hydrated, and that back online its Try again reloads from the network.

**Trade-offs:**

- **The snapshot is taken at install.** `sw.js` is byte-identical across deploys, so a device keeps the snapshot of the deploy it installed on until `sw.js` changes. The snapshot stays self-consistent (its own HTML and chunks), so the offline page works; it just doesn't pick up a redesign until then.
- **Only fonts the HTML preloads are saved.** Inter's other subsets, named only in the CSS and loaded by unicode range, are not. The offline page's text uses the preloaded Latin subset.
- **Lie-fi** (`onLine` true, no connection) shows the browser's own error, as D-062 accepts.
- **The browser still wakes the worker** for each request's fetch event. The handler returns without answering, so nothing depends on the worker staying alive. Chromium's static routing (`addRoutes`) could skip even that, but WebKit doesn't support it.

**Rejected:**

- **Cache-first only for assets already saved** (an in-memory index): the worker still answers online, the index lags after a worker restart, and it's more code.
- **A hand-written static `offline.html` with inline styles:** a second copy of the offline page's design that drifts, and the page's look is the owner's.

**Proposed, not built: refresh the snapshot after a deploy.** The registrar would post the worker a message after a production page load, at most once a day. The worker would load `/offline` and compare the assets it names with the saved ones. If they differ, it would install a new snapshot and replace the old one only once all of it is saved. That's network work on page loads and a message protocol to test end to end, so it isn't trivial, and it isn't built.

## D-114 Start over is the same on the web and the iPhone

The owner's rule: the web and the iPhone app have the same features; port the missing side, never remove. The app's Start over differed from the web's in two ways: a limit of three resets an hour, which only the app enforced, and a first day the person picks, where the web always used the first of the month. And the two took their locks in opposite orders: the app locked the owner's profile and then wiped, the web wiped and then updated the profile. A web and an app reset of one owner at the same moment could deadlock (40P01): one of them answered 500, and nothing was corrupted.

**One limit and one lock order, in the use-case.** `workspace.resetWorkspace` now does, in this order, each refusal before anything is wiped:

1. lock the owner's profile row (`FOR UPDATE`), so resets of one owner queue there;
2. allow at most `RESETS_PER_HOUR` (3) `workspace.reset` rows in the last hour (database time), whoever made them: the web, the app, the operator script (a dry run's row rolls back with it, so only `--apply` counts);
3. the first day (`requireTrackFrom`, as before);
4. the demo.

A refusal is `NettError('rate_limited')` with `detail.retryAfter`: the seconds until the hour holds fewer than the limit, which is when the (resets − limit + 1)-th oldest leaves it, not the oldest. `audited` logs it as `denied` for both callers. The app API sends it as before (429, `Retry-After`, the same words), and the app shows those words. So does the web, in its toast: "You started over 3 times in the last hour. Try again in 20 minutes." DB tests run a web and an app reset of one owner at once, and count both callers toward one limit.

**The web picks the first day.** Under "Then", the shared DatePicker "After starting over, count from", any day up to today in the owner's zone, with the app's explanation. Its name is its own: Profile's Track from, on the same page, is "Start counting from" (the app's words), and a screen reader must tell the two apart. It starts on the first of this month, what the web used before, so nothing changes for someone who leaves it. The sheet's consequence names the day, as the app's does: "Then Nett counts from 1 Nov and you set it up again." The server checks the day as before.

**Counts per line, in things a person counts.** Under each line Start over deletes, what it holds today: "1,204 transactions", "4 questions, 3 rules". The things are named on the tables that hold them (`WORKSPACE_TABLES` `things`), so the lines and their counts come from one list, and `countStartOverThings` counts them through RLS in one query. Table row counts couldn't say this:

- `accounts` holds accounts, categories and people, plus the 28 places every new owner gets;
- `sms_events` holds only declined and cancelled alerts (the SMS themselves are `originals`);
- one payment is several rows.

So accounts are money places without a system role; categories are the spending ones beyond the 15 every owner starts with (`NEW_OWNER_CATEGORIES`, held to a new owner's by a DB test) and the income ones no income source uses (an income source is counted with the plan, never twice); texts and photos are `originals` by kind, statements are imports, and every other thing is its table's rows. A new owner's workspace counts nothing, so no line says anything. The words come from `@nett/core` `countText`: singular and plural, thousands grouped as money is. Kept lines stay labels only. If the counts can't be read, the lists still show (web and app).

**One typed-phrase rule and one date shape.** `@nett/core` `typed-phrase.ts` holds the rule and both phrases ("start over", and D-107's "delete my account"), and `ledger/dates.ts` holds `ISO_DATE_FORMAT`. The web's ConfirmSheet and actions, the use-cases (account deletion) and the app API import them. D-107's `packages/server/src/typed-confirmation.ts` was already this rule for one phrase and was written to move here; it did, and the server file, the web's re-export, the app API's copy and the test that read the web's source as text are gone. The sheets still send what was typed (D-107), and Start over sends the day with it.

**Files that stay are traceable on both sides.** After the commit, `platform/start-over-files.ts` removes the owner's stored files for both callers. A failure writes one log line naming Start over and the owner (never a path) and one outcome row: `web.start_over_files` or `app.reset_workspace_files`, outcome `error`, detail `{ error: 'storage_failed' | 'no_storage_key' }`. Start over's leftovers need their own clean-up path. The scheduled clean-up D-107 plans finds folders whose owner is no longer in `auth.users`, but these belong to owners who still exist, so that sweep never reaches them, although D-107 lists them. Their path: for a live owner, compare the objects under their folder with the files their rows still name, or try the removal again where an outcome row says the files stayed. D-119 builds the second, and with it D-107's sweep. The web's record is that `web.start_over_files` row (and the log scope of the same name), not the `web.start_over.files` D-107 names.

**The activity log names the app's actions.** The web reads every `app.*` action in the words of the app's own activity screen, with "You, on the iPhone" as who. Who is decided by the actor's label (`APP_ACTOR_LABEL`, now in `@nett/server` `app-actor.ts`, which the app API re-exports), so the rows a use-case writes inside an app call, such as Start over's own `workspace.reset`, name the iPhone too; an `app.` action without a label still does. Its source scan now covers `packages/app-api`, the route table's writes and the app's own rows, so a new app action without a label fails the test.

**Contract changes** (nothing removed or renamed):

- `workspace.resetWorkspace` can refuse with `rate_limited` (`detail.retryAfter`, `detail.resets`). The app API's answer is unchanged.
- New in `workspace.ts`: `RESETS_PER_HOUR`, `START_OVER_THINGS` / `StartOverThing`, `countStartOverThings(ctx)`, `startOverCountText(counts)` (`{ label, summary }` per Deletes line), `NEW_OWNER_CATEGORIES`. `WORKSPACE_TABLES` entries gain optional `things`.
- The app API's `GET /v1/workspace` now sends each deleted line's `summary` (the web's `startOverCountText`) and no longer `rows`. Dropping `rows` breaks no app build: NettKit has read Start over's lines by `label` only since it first shipped (#56), so the change keeps to the app API's additive-only rule for v1 (docs/ios/ARCHITECTURE.md §4.1).

**Proposed, for the owner:**

- The nouns and what each counts: account, category, person, transaction, statement, text, photo, question, rule, cap, shared bill, income source, goal, project, investment, cash count, alert. Answered questions, undone rules and voided transactions are counted, since they go too. Income sources are counted with the plan.
- Start over's day under "Then" with the label "After starting over, count from" (named apart from Profile's "Start counting from" on the same page; the app has one picker per screen and keeps its words).
- Income categories no income source uses are counted as categories (the app has no word for them yet).
- The limit toast's title, "Too many requests" (the web's title for every limit).
- Activity log words without an app precedent: "You changed a payment’s category" (the app's Change category), "Too many requests in a minute" (the app's per-minute limit), "Stored files stayed after Start over".
- The operator script is held to the limit too.

## D-115 After an item leaves, focus goes to the next one, else the section's heading

**Owner rule (4 Dec 2026):** when an action removes an item from a list, focus moves to the next item in the list, else to the section's heading. It's standard accessibility practice and applies to every similar case without asking again.

D-113 left the confirmations whose opener leaves after a confirm without a target, so focus fell to `<body>` once the item went. They now follow the rule:

- **Settings: Revoke a device or an agent token, Disconnect an app, Remove a passkey.** `ConfirmButton` works out the target before the action runs (`lib/focus-after-removal.ts`): the first control of the next row (a row with nothing to focus is passed over), else the heading of the section around the list. Done, `onConfirm` settles with it (D-113's `focusOnClose`), so it holds whether the row leaves before or after the sheet closes. The last connected app takes its "Connected apps" list heading with it, so the section's heading ("Agents") is the target.
- **Plan: This payday.** Moving or skipping removes the whole section, so focus goes to the next section's heading, "Payday and savings". The parent names it (`nextHeadingId`).
- **Questions: Void,** from a card's void option and from Something else → Void. The answer is optimistic, so the card leaves before the sheet closes, and the next card only exists after the re-render. So the target is resolved when the sheet closes: `useSheetFocus` (and so `ConfirmSheet` and `ResponsiveSheet`) takes a `returnFocus`, used only when the control that opened the sheet has left the page. The stack's is the front card's question, else the section's heading (`lib/questions/stack-focus.ts`). Something else's other answers take the card away too, and now land on the next card the same way.
- **Unchanged:** Cancel, Escape and a failed action return focus to the control that opened the sheet, as before.
- **Headings** that can take focus have `tabIndex={-1}` (never in the tab order): Settings' Devices, Agents and Passkeys, Plan's Payday and savings, Home's questions, and on the Questions page its stack heading and the page's own heading (a linked question's queue has no section).

**Tests:** component tests per screen, for both orders (the item leaves before or after the sheet closes) on desktop and phone, and for Cancel and a failed action. Mutants that drop the target fail them. J10 checks that revoking its only token focuses "Agents".

## D-116 A journey's second browser comes from a fixture that closes it

J8 opened two browser contexts with `browser.newContext()` and never closed them. J14 and J26 closed theirs only when the test got that far. A context left open stays in the worker's browser for every later test in it, and Playwright starts tracing it again at the start of each test.

- **What it cost.** In a one-worker run, the mobile (WebKit) project slowed after J8, test by test. By J15, every click took about five seconds, and J15 ran out of its two minutes. That was the same failure three release gates in a row. J8 straight before J15 passed: the cost builds up over the tests between them.
- **The fix.** With J8's contexts closed, the same run had J13 at 17 s instead of 55 s, J14's copied-cookie test at 1.4 s instead of 22 s, and J15 at 12 s. The desktop (Chromium) project never showed it.
- **The rule.** A journey that needs another browser takes it from the `otherBrowser` fixture (`e2e/support/fixtures.ts`). The fixture opens a context on the project's settings and closes every one it opened when the test ends, passed or failed. J8, J14 and J26 use it. `packages/core/test/scripts/e2e-browser-contexts.test.ts` fails on any `newContext(` under `e2e/` outside the fixture, so a journey cannot open one that outlives it.
- **Not changed:** a second tab of the test's own browser (`page.context().newPage()`) closes with that context, as before.

## D-117 AI proposes, code decides, and the person confirms

Nett gains AI for questions (batch 1 of 3: categories, "Something else" in the person's own words, memory, consent, admin panel v1). The design is [docs/ai.md](ai.md); the contract is `packages/server/src/contracts-ai.ts` and `contracts-ai-model.ts`; the disclosure copy is `@nett/core/ai-disclosure.ts`. This entry records what the batch fixes and why. It amends principle 2 of ARCHITECTURE.md ("no LLM"): the deterministic core stays, and the model becomes one more source of proposals in front of it.

**Fixed for the batch:**

- **One provider, server-side.** OpenAI only, model `gpt-6-luna`: the Decisions API for categories, the Responses API with a strict JSON schema for free text. The key is a server secret (`OPENAI_API_KEY`), never in a client.
- **The model only proposes.** It never changes an amount, a balance, a link or reconciliation. Every output is validated by code, and nothing the person explains reaches the ledger before their Confirm. A wrong proposal costs a correction; a model that could write money would cost trust in "exact to the cent".
- **Category order:** rules, templates, user-confirmed history, AI, question. Merchant history counts only the person's own classifications (answers, confirms, entries, edits, their rules): until now it counted its own guesses, so one wrong guess could teach itself, and AI auto-files would have done the same at scale.
- **Three scores, all required.** `needs_owner < 0.5`, `business_known ≥ 0.6` and top category `≥ 0.8` auto-file; anything else is a question with the AI's suggestion pre-selected. In the pilot, unknown merchants still scored 0.92–0.97 on a guessed category and only `business_known` caught them. The thresholds are config, stored with every decision with their version, so a change can be measured against the decisions made before it.
- **The least data.** The category call sends the scrubbed descriptor (original script), direction, country and currency, plus the category names; the explanation call adds the person's words, the payment, a bounded window of candidates, people's names and relevant facts. Never account or card numbers, balances, SMS text, references, phone numbers, identity or unrelated history. Requests use request-local refs instead of database ids, which also makes "the id is one we sent" a cheap, exact check. Descriptors are untrusted input. The request types are pinned by a type test, so the payload cannot grow without a new disclosure version.
- **Proposals, not answers.** Free text becomes a server-side proposal (RLS, about 30 minutes, versioned) with an exact preview of the drafts: the split, repayments, cash entries and each person's balance change. Confirm writes the stored drafts, never a fresh reading. Undo follows D-070 across every entry: refused once anything was touched, idempotent. Remember is offered only after Confirm.
- **Memory is structured and owned.** A fact keeps the structured form, the original words, the source payment and its date; the person lists, edits and deletes facts. A remembered split pre-fills by exact merchant identity and never files by itself.
- **On by default, said plainly, always a way out.** The disclosure is shown at sign-up, from one source; Settings has the switch; off means rules and questions only. Off, the spend cap, an outage and a timeout all fall back to the normal question, never a silent default.
- **Admins see aggregates only.** The panel never shows a person's transactions, descriptors, explanations or memory; every admin action is audited; a time-limited, logged support grant is designed and left unbuilt.
- **Measured before changed.** A synthetic labelled Sri Lankan descriptor set lives in the repo; CI replays recorded model answers; a manual paid run reports precision, held rate, must-ask recall, cost and latency.

**Contract choices made in phase A** (the agreed names are unchanged):

- `ai_unavailable` is a `NettErrorCode` with `detail.reason` (`off`, `cap`, `outage`, `timeout`), raised only through `aiUnavailable(reason)`. The app API answers it 409, never 5xx and never a sign-out; until the iPhone side's routes add their own code and body, its map sends `conflict`, also 409. The web's default copy offers the question's options rather than "Try again".
- Explain and Answer take `sql`, a caller and `ports`, not a `Ctx`. A model call of up to 15 s must not hold a pooled connection in a transaction, and `audited` retries its callback, which would call OpenAI twice. So they audit themselves, under an action the caller names (`app.`, `mcp.` or `web.` + `explain_question` / `answer_proposal`, a union, as `demoSignIn` takes its caller's audit): a shared use-case can't know its caller's prefix. The actor and the action travel together as the caller, which keeps the use-case within the four-parameter limit.
- The undo ticket's `version` is the proposal's version, and "touched" is decided by a fingerprint stored at Confirm. One meaning for `version`, and nothing a client could forge.
- Confirm takes the preview's `version`, so a preview overtaken by another device's answer is refused (`moved_on`) instead of applied. The app API's route requires it (no shipped build calls it, and app routes take a JSON object or nothing); the use-case and MCP take it optionally.
- The two AI errors name their fields on the wire: `reason` on `ai_unavailable`, `refusal` on `conflict`, both from the NettError's detail, so the web, MCP and the app agree.
- Five enums may gain values, each with a rule for a client that doesn't know a value (a draft kind: no Confirm; a follow-up kind: show it as unclear; a provenance: none; a refusal or a reason: show the message). Every other enum is closed and decoded strictly.
- In the demo workspace AI is off until the owner decides: anyone can hold a demo session, its visitors never see the disclosure, its consent and rate limit would be shared, and their words, names included, would go to OpenAI. Remembered splits still pre-fill there.
- A remembered split's proposal is made on writes (a question raised, a fact saved), because the app API's reads run read-only. It lives while its question is open rather than for 30 minutes.
- `QuestionCard`, `ProfileView` and `ProfilePatch` gain their fields in phase B, with the behaviour that fills them; phase A pins them as `QuestionAiFields`, `AiProfileFields` and `AiSettingsPatch`.
- A draft kind a client does not know means no Confirm on that client, so later batches can add kinds without a breaking change.

**What it costs:** a second source of truth to keep honest (the eval and the recorded fixtures); an external dependency on the explanation path, kept off the SMS and import paths by running category decisions as jobs after the commit; and model spend, bounded by a daily cap that switches AI off. The proposals still open for the owner are listed in docs/ai.md §15.

## D-118 Every session check is bound to its person and its kind, and MCP asks whether a client's session is still live

**Found 5 Dec 2026**, following D-090's and D-111's "Not done". Three gaps:

- **The check wasn't bound to the person.** `nett.session_is_active(session_id)` answered whether a session row was live, not whose. Every caller had already verified the token's signature, so `sub` and `session_id` came from the same signed token: binding them is defence in depth, so that a forged or mismatched pair can never pass.
- **The web and the app API never asked the database what kind of session it was.** D-111's claims check (`signInClaims`) refuses any token carrying `client_id`. Nothing checked that the session row itself was a sign-in rather than an OAuth client's grant session. That's D-111's recommended second layer.
- **MCP never asked whether an OAuth client's session was still live.** It verified the JWT and the person's Nett grant for that client. After the person's sessions ended (Sign out everywhere, account deletion), the client's access token kept working until it expired, up to an hour. D-090 closed the same gap for the app.

**The checks** (migration `20261205400000`, both `security definer`, search path pinned, plpgsql, for `nett_app` and `service_role` only, through `system.ts`):

- **`nett.sign_in_session_is_active(session, user)`** (`signInSessionIsActive`), for the web and the app API: the row exists, `user_id` is the token's `sub`, `oauth_client_id is null`, and it's before `not_after`.
- **`nett.client_session_is_active(session, user, client)`** (`clientSessionIsActive`), for MCP: the same, with `oauth_client_id` equal to the token's `client_id`.
- **A null argument matches nothing** (`=` with null is never true), so a missing client can never pass for a sign-in, nor a sign-in for a client. An id that isn't a UUID is false without asking the database. GoTrue's client ids are UUIDs.
- **The TypeScript takes named fields** (`{ userId, sessionId }`, plus `clientId`), never positional strings, so the user and the session can't be swapped.

**Why both layers on the web and the app API.** The claims check refuses a client's token without a database query and covers every token shape. The row check covers what claims can't show: a token whose `client_id` was dropped (Auth never refreshes a client's session into a token without it, and the probe pins that), or a `sub` paired with someone else's session. Either layer alone holds today. Together, neither a GoTrue bug nor a forged pairing gets a client's session treated as a person's sign-in.

**MCP.** For an OAuth access token the order is: verify the JWT, then its claims, then whether the session is live, then the grant. So an ended session is refused before the grant is read or marked as used.

- **A dead session gets the same answer as an expired token:** 401 `invalid_token`, "The access token is invalid, revoked or expired." A token naming no session, or a session id that isn't a UUID, gets the same answer.
- **When the database can't answer** (an error, or no answer within `SESSION_CHECK_TIMEOUT_MS`, 8 s), the answer is unknown, as in the app API: 503 `temporarily_unavailable` with `Retry-After: 5` and no challenge, never a 401. A lost answer never reads as "still live", and an outage never makes a client drop or re-authorise its connection.
  - **The deadline races the query** (`withinDeadline`, as on the web), not just a bare abort signal. For a query with parameters, postgres.js 4.2.0 first waits on a Parse/Describe round trip, and an abort during it only marks the query halted: no cancel, no reject. Against a database that went silent with the query on the wire, a bare `AbortSignal.timeout` of 1 s was still hanging at 90 s in review, with no 503 and no log line. The race answers at the deadline whatever the database does. Its signal still withdraws a query that is waiting for a pool connection, so that one is never sent.
  - The failure is logged through `onSessionCheckError` (the function's one line: error name and message). This deliberately isn't the MCP transport's `onError`, whose messages can quote the request.
  - **One deadline for both Edge functions:** `SESSION_CHECK_TIMEOUT_MS` in `packages/server/src/system.ts`, 8 s. The app API and MCP have the same two-connection pool. The app API's check (D-090) had the same flaw: it hung for more than 25 s against its 8 s. It now races the same deadline.
- **Personal access tokens have no session** and are unchanged.

**`oauth_client_id` on GoTrue v2.199.0** is `uuid`, nullable, with a foreign key to `auth.oauth_clients(id) on delete cascade` (GoTrue's migration `20250904133000`, read from the v2.199.0 image). The test fixture (`packages/server/test/db/fixtures/gotrue-sessions.sql`) now carries the column and the foreign key, and a GoTrue-shaped `auth.oauth_clients`, so a test's client and session rows insert the same way on the bare image and on a real stack (`packages/server/test/db/auth-sessions.ts`).

**The hosted-rename risk.** The checks are plpgsql naming GoTrue's columns. Hosted Auth upgrades on Supabase's schedule. If an upgrade renamed `oauth_client_id`, `user_id` or `not_after`, every check would error. Nothing would pass: the web would show its error state, and the app API and MCP would answer 503 (OAuth only; PATs keep working). Still, it's an outage across every surface.

- **The early warning** is `scripts/auth/check-oauth-token-shape.ts`, run after every Supabase CLI upgrade. It now also reads the local database (`DB_URL`, loopback only). It asserts the four columns exist with GoTrue v2.199.0's types. It asserts that the client's session row names the client and the person's names none. It asks both checks about both sessions, before and after Sign out everywhere.
- These new assertions haven't been run against a local stack yet. Run the probe once the migration is applied.

**Deploy order:** apply the migration before deploying the web app and the `app` and `mcp` functions. Code ahead of the migration fails closed, not destructively: web pages show their error state, and the app API and OAuth clients on MCP get 503s until it's applied. Nobody is signed out.

**`nett.session_is_active(uuid)` stays** in this release, so a rollback of the code still works. Nothing calls it once this release is deployed. A later release drops it in its own migration; a DB test pins that it's still there until then.

**Tests:**

- Each function on the database: a live session of each kind for its user; another user's id; the other kind; the wrong client; past `not_after`; a deleted row; a deleted client (its sessions cascade); null arguments; ids that aren't UUIDs (not asked); a withdrawn check is never sent; `anon` and `authenticated` refused, both by privilege and by an actual call.
- MCP over real requests: Sign out everywhere refuses the OAuth token at once while the person's PAT still works; a deleted account; every way a session can fail to be the token user's live grant session for its client; the grant isn't marked used when the session has ended; a database error and a saturated pool each give a 503 within the deadline, reported once.
- The app API: another person's live session, and an OAuth client's live session presented as a sign-in, are both 401. The session check reads the user from its own field, `AppSignIn.userId` (the verified `sub`), never from the audit actor, as D-090 has it for the session id.
- A silent database (a fake Postgres that completes startup, then answers nothing, not even a cancel; `packages/server/test/support/silent-postgres.ts`): MCP answers 503 with `Retry-After` and reports once, and the app API's check is unknown, each within its deadline. Both failed before the race.
- The web: the check is asked about the token's own (lowercased) user and session.

**Supersedes** D-090's and D-111's "Not done" bullets about binding, and D-108's sentence that MCP honours a client's access token until it expires.

**Not done:**

- **The privacy page** still says what a connected app holds "stops working within an hour" after Sign out. That's still true: on MCP it now stops at once. Saying "at once" is a copy change for the owner (D-108's drafts).
- **Errors from the grant and PAT lookups** still reject the MCP request (a 500 from the runtime), as before. Only the session check got the 503 treatment.

## D-119 A daily clean-up removes the stored files nothing owns, and nothing else

D-107 and D-114 left two kinds of stored files that nothing removed: a deleted owner's upload that landed after the deletion's last sweep, and an owner's files after Start over failed to remove them. `platform/storage-sweep.ts` removes both, once a day, conservatively.

**What it removes.**

1. **Gone owners' folders.** In each bucket Nett stores files in (`SWEPT_BUCKETS`: `originals`), the folders at the root named as a user id (a lower-case uuid, never the nil id) whose owner is not in `auth.users`. After the root is listed, the database says which ids are gone (`nett.auth_users_absent`, at most 1000 ids a call). Just before each folder's delete it is asked again, for that owner alone (`authUserExists`): an owner found after all keeps every file, and the run logs it. Only that owner's files older than the grace period go, by exact path (`removeOwnerPaths`, which refuses any path outside the owner's folder before calling Storage).

   **Too many gone at once is refused.** When every owner folder asked about looks gone, or more than half of at least ten (`maxGoneShare`, `goneShareMinFolders`; `tooManyLookGone`), part 1 removes nothing that run, in a dry run too. The database and Storage may then not be one project's (a mis-set environment, a preview deployment with the production switch), and every live owner would look gone, the check before each delete included. The refusal is logged, flagged in the record (`goneOwners.refused`, with `folders` and `found` beside it) and in the summary line, and names no owner. Part 2 is skipped that run too: its owners come from the database, but their files would be listed in the same Storage part 1 just distrusted, where an empty listing proves nothing, and a cleared row written on it would hide the owner's real leftovers for good.

2. **Start over's leftovers.** Owners who still exist whose last outcome row `web.start_over_files` or `app.reset_workspace_files` (outcome `error`) is older than the grace period, and not yet followed by the clean-up's own row (`nett.start_over_leftovers`, oldest first). The removal is tried again as Start over scoped it (the owner's folder in `originals`), but only for files stored before that row, and never a file the owner's rows still name (`nett.originals.storage_path`, read through RLS as the scheduler, compared in any letter case). When none is left, and Storage removed every file asked for, a row in the owner's activity log says so (`system.start_over_files_removed`, the scheduler as actor, detail `{ removed, through }`). `through` is the failure it covers, as `nett.start_over_leftovers` answered it (to the millisecond), never the time the row was written: that row takes off the list only the failures up to `through`. A later failure, even one younger than a day while the earlier one was retried, stays listed and is retried once it is a day old. A row without a well-formed `through` covers nothing.

**What it never touches.**

- A live owner's folder in part 1: it is never listed.
- A file younger than a day (`graceMs`, 24 h), which may be an upload still in flight. A file Storage gives no usable time for counts as young.
- In part 2, a file stored after the failed removal being retried (the owner's new imports), or one a row still names. The second covers a race Start over itself has: an import whose transaction commits after the reset's wipe keeps its row, while its file was stored before the reset.
- A folder not named as a lower-case user id, or a file at a bucket's root.
- Auth and its configuration, and any row but its own run record and the cleared row.

**Bounded.** `STORAGE_SWEEP_LIMITS`: at most 50 owners per part per run, 5,000 files per run (both parts together), 20 s for every call to Storage or the database (`withinTime`, as account deletion does), and nothing new starts after 120 s, counted from before the record begins: no owner, no question about who is gone, and not part 2's query. The worst case is 120 + 4 × 20 + 20 = 220 s (the budget, one owner of part 2 already started, then the record's finish), inside the route's 300 s. A cap or the budget that leaves work the run knows of sets `capped`, and the next run continues. One owner's failure (a listing, a check, a removal, a timeout) is counted, logged with the owner id (never a path), and tried again by the next run. A failed root listing or who-is-gone question ends part 1 only; a failed leftovers query ends part 2 only. The limit of this shape: a bucket's root must list within one call's 20 s (tens of thousands of folders). Past that, part 1 fails in every record (`failed`) and needs a cursor.

**Idempotent.** Every delete is of exact paths these rules chose, so a second run, or a run that stopped halfway, removes nothing it should not, and the rest goes next time. Part 2's cleared row is written only once nothing older than the failed row is left and Storage removed every file asked for (fewer means a file went meanwhile: the next run lists again); if writing it fails, the next run removes 0 and writes it. One run at a time: `nett.begin_storage_sweep` refuses while a run started in the last 15 minutes is unfinished (an advisory lock makes two begins queue). An older unfinished row is a run the platform cut off, left for an operator to see.

**Dry run first.** Every run is a dry run until the web has `NETT_STORAGE_SWEEP=delete` (exactly that: `isStorageSweepDeleting`; anything else, or nothing, is a dry run). It is set for Production only, never for Preview or Development, whose database and Storage need not be production's. A dry run lists and counts what it would remove and writes its run record; it deletes nothing and writes no cleared row. With removing on, a POST with `{"dryRun": true}` still forces a dry run (an operator's check). A body can never switch removing on. Rollout: deploy (dry), read a few runs' records, check part 1's owner ids against `auth.users`, then set the variable.

**The record is a small table, not a log line or an audit row.** `nett.storage_sweeps`, one row per run: when it started and finished, whether it was a dry run, its counts per part (part 1's with `folders` asked about and `refused`), `capped`, and part 1's owner ids (random UUIDs of gone accounts). Never a path or a file name, and never a live owner's id: part 2's owners are recorded only in their own activity log, where Start over's failure already is. RLS forced with no policies; written only through `nett.begin_storage_sweep` and `nett.finish_storage_sweep` (security definer, `nett_app` and `service_role`); rows older than 30 days are pruned when a run begins. A table, because:

- an audit row needs an owner (`nett.audit_log.owner_id` cascades from `auth.users`), part 1's owners are gone, and a run is no owner's;
- a log line lasts about an hour on Vercel's Hobby plan, and the dry run is meant to be read over days;
- D-107 deferred the table because nothing would read it; the clean-up and its operator now do.

Each run also logs one line per gone owner (`storage sweep: gone owner <id>: 2 removed, 0 kept for now`) and a summary of counts. The route answers counts only: pg_net keeps answers in the database for a while.

**Scheduled by pg_cron, on its own route.** `POST /api/cron/storage-sweep` (`CRON_SECRET`), daily at 21:37 UTC (03:07 in Colombo), clear of the hourly tick at :07. `nett.call_app` now allows the path and `nett.schedule_jobs` adds `nett-storage-sweep` (migration `20261205120000_storage_sweep.sql`, guarded as before: nothing is scheduled or sent without pg_cron, pg_net and the vault secrets). Not inside the hourly tick: a job that deletes gets its own 300 s and its own failure, an operator's dry run is one POST, and nothing in the tick waits on Storage.

**Not built: comparing every live owner's files with their rows.** That would find live owners' files that no row names for some other reason, and none is known: uploads are stored inside the use-case's transaction under a fresh random name, and the known ways a file outlives its row are Start over's failed removal (handled from its outcome row) and the race above (where the row survives, so the file is not orphaned). It would list every owner's folder every day and delete on the absence of a row, so a bug in the reference query would delete live files. Revisit if a new way to leave files appears.

**Still open from D-107:** purging Auth's audit entries of users no longer in `auth.users` whose purge never ran. This clean-up is files only. On production the table is empty (D-107).

**Proposed, for the owner:**

- The privacy page's "A file still uploading from another tab or device while your account is deleted can be left in storage: Nett doesn't clean such files up on its own yet." stays true while every run is a dry run, and becomes false once removing is switched on. It then needs words about the daily clean-up (such a file goes at the first daily run after it is a day old, so it stays up to about two days) and about the record keeping a deleted account's id for 30 days when its leftover files were removed. The account-deleted page's "can stay in storage for now" too. Not reworded here.
- The activity log's words for the cleared row: "Stored files left after Start over removed". The iPhone app's activity screen has no words for it (nor for `web.start_over_files` and `app.reset_workspace_files`) and shows its generic ones.
- 30 days for the record, and 03:07 in Colombo for the run.

**Contract changes** (nothing removed or renamed):

- `platform/demo-storage.ts`: `StoredObject`, `listRootFolders`, `listOwnerObjects`, `removeOwnerPaths`. `removeOwnerObjects` behaves as before.
- `system.ts`: `absentAuthUsers`, `listStartOverLeftovers`, `beginStorageSweep`, `finishStorageSweep`.
- New: `platform/storage-sweep.ts` (with `tooManyLookGone`); `createStorageSweepHandler` and `isStorageSweepDeleting` in `platform/routes.ts`; the web route; `NETT_STORAGE_SWEEP`; `logServerInfo` in the web's `lib/server/log.ts`.
- The audit action `system.start_over_files_removed`, detail `{ removed, through }`. The outcome rows `web.start_over_files` and `app.reset_workspace_files` (their names and outcome `error`) are now read by the clean-up: renaming them means changing the migration's function and index too.
- Migration: `nett.storage_sweeps` (listed in `WORKSPACE_UNOWNED_TABLES`, so neither a reset nor a deletion touches it), four functions, the partial index `audit_log_start_over_files_idx`, `call_app`'s allowed paths, `schedule_jobs`.

**Tests:**

- Unit, against fake Storage and database ports: each rule above, the caps and the budget, timeouts, one failure not stopping the run, idempotence, the dry run, the refusal, a later Start over failure surviving an earlier one's cleared row, and what the record and the log hold. Mutants that drop the check before deleting, the grace period, the row's cutoff, the named-file guard, the refusal, `through`, a cap or the budget, or the dry run each fail them. Also the Storage functions against the fake REST API (the later of creation and update), the route, and the delete switch.
- DB, under the real schema with each file's own users: the two queries (a live owner is never listed as gone; a cleared row covers only up to `through`, to the millisecond, and one without a well-formed `through` covers nothing), the run record (in a transaction that is always rolled back), who may reach it, and one run end to end with a fake Storage, in which a live owner's folder is never listed.

## D-120 The iPhone app's two checks are required, and report on every PR

Until now the iOS workflow ran only when a PR touched the app's paths, and its checks weren't required. A red iPhone build or a drifted fixture could merge if nobody waited for it. Requiring them as they were would have left every other PR waiting forever for a check that never starts. Until #81, the iOS build also shared the name `build` with the web build, so either could answer for the other.

- **Every PR runs the workflow.** Its `changes` job decides whether the change touches the app, its fixtures or the sources they are generated from. `scripts/ci/ios-paths.ts` holds the one list. A PR compares from its merge base; a push to `main` compares with what it moved; anything else runs everything.
- **The work runs only then:** `generated: checks` on Linux, and `ios-build: macOS` (`swift test` plus the unsigned build) on a Mac.
- **The required checks are two small Linux jobs, `generated` and `ios-build`.** Each runs `ios-paths.ts gate`. It passes when `changes` succeeded and its work either passed, or was skipped because the change doesn't touch the app. Anything else fails it, including a failed or cancelled `changes` and an empty or misspelled answer. The verdict is a tested function, not inline shell. A skipped job would count as passing, so a broken change check must never be able to skip the work silently.
- **The diff counts both ends of a move, reads names unquoted, and matches without case** (`git diff --name-only --no-renames -z`, lowercased: a Mac checks out case-insensitively). With rename detection on, moving a file out of the app would list only its new path and read as no app change. A name git would quote wouldn't match the list either. When the diff can't be read, the script fails the job; when there's no base, it says `true`.
- **The change check and the gates check out only what they run** (#92):
  - The list is the script, its relative imports, and the root's `/package.json` (Bun's version).
  - It's an exact, non-cone sparse list on a blob-less clone. The leading slash anchors `package.json`; bare, it would match every one in the repo.
  - `changes` keeps the full history it diffs.
- **A full checkout never filters.** A blob-less clone followed by a full checkout makes a second fetch for every file's contents. That second fetch once stalled a required check past its limit. So every full checkout, in every workflow, is a plain shallow fetch. `packages/core/test/scripts/workflow-checkouts.test.ts` checks that for all of them.
- **A base change doesn't re-run the checks.** GitHub sends only `edited` for a retarget.
  - Adding `edited` unfiltered would re-run everything, Mac included, on every title or body edit, and cancel a Mac run in flight: a cost, not a hole.
  - Filtering it with a job-level `if` on a base change would be a hole, because the jobs it skips count as passing.
  - So the rule is a process one: after a PR's base changes (a stacked PR retargeted once the one below merges), push a commit or close and reopen it before merging. Re-running the old run doesn't count: it replays the old event, with the old base. This staleness affects every required check, not only the iOS ones.
- **The script has exactly two modes:** no argument (the change check) and `gate`. Any other argument fails, so a renamed mode can never fall through to an answer that exits 0.
- **The ruleset** (`main: PR-only, squash, linear, checks`) requires both, alongside the eight it already required. The workflow change merged first, so the two checks existed before the ruleset named them.
- `packages/core/test/scripts/ios-paths.test.ts` holds it all:
  - the matcher: a neighbour that only shares a prefix doesn't count;
  - the real script against a throwaway repository: a move out of the app, a quoted name, and an unreadable diff that never answers `false`;
  - the gate's truth table;
  - the workflow's shape: no path filter, each gate on its own work job, work only for an app change, and no `continue-on-error`.

## D-121 AI phase B1: one migration for the whole schema, a two-part gate, and memory edits that clear stale pre-fills

Phase B of AI questions and memory (D-117, [docs/ai.md](ai.md)) ships as three PRs. B1 lays the whole of §13's schema in one migration (`20261205500000_ai_questions_memory.sql`), so B2 (proposals, the OpenAI adapter) and B3 (trusted history, the category pipeline) add code only. B1 builds on part of it: the profile's switch and consent, the gate and spend cap, memory (list, edit, delete) and MCP's `list_memory`. The rest is schema only until its phase: `ai_proposals` and `ai_calls` (B2); `transactions.classified_via` with no backfill (every row reads `unknown`), the trusted-history index, `questions.provenance` / `preselected_option_id`, `ai_decisions` and `ai_jobs` (B3); `ai_daily_stats` and every `nett.admin_*` function (D; `nett.is_admin()` exists).

**The gate has two parts, each where its facts live.** `packages/server/src/ai/gate.ts` decides, in this order: the person's switch, their consent to the current disclosure, the demo, whether the runtime has a model (`AiPorts`, so an OPENAI_API_KEY), then Nett's switch and cap. The person's choices come first, so a person who switched AI off hears `off` even on a capped day. `nett.ai_gate()` answers only Nett's part, because no signed-in role can read `ai_settings` or `ai_spend_daily`. One query reads both. The decision is a pure function, `decideAiGate`, unit-tested per reason and order. Refusals carry a `cause` (`switch`, `consent`, `demo`, `no_model`, `global`, `cap`) for tests and logs; the person only hears the reason (`aiUnavailable`). Why not all in SQL: the disclosure version and the policy are TypeScript, and a pure decision is testable without a database.

**The gate never writes.** It must work in a read-only transaction. A cap from an earlier Asia/Colombo day therefore _reads_ as lifted when `cap_reenables_next_day` is on, and `nett.ai_record_spend` writes the lift on the next call. `ai_record_spend` adds a call's cost to the day's row in one `insert … on conflict do update`, so concurrent calls queue on the row and none is lost. It switches AI off (`disabled_reason = 'cap'`) only at the call that reaches the cap, and leaves an admin's `manual` off alone. The cap is checked before a call and spend recorded after, so concurrent calls can overshoot by at most their own cost (§13.9). Both functions refuse a caller with no `auth.uid()`.

**The owner's open proposals stay config, in one place each.** `AI_POLICY` (`packages/server/src/ai/config.ts`) holds the disclosure version, existing people needing the notice (true), AI in the demo (false), 30 explains an hour and 30 days before a proposal's words are cleared. B2 consumes the last two. The cap's next-day re-enable lives in the database instead (`ai_settings.cap_reenables_next_day`, default true), next to the cap it governs, where the admin panel will change it. So does the cap itself: USD 5.00 a day, a proposal for the owner (docs/ai.md §15).

**Schema choices beyond §13's list:**

- `ai_calls.price_version`: the cost is only comparable across price changes with the version it was priced at.
- `ai_proposals.remembered_at`: `remembered_fact_id` goes null when the person deletes the fact, and Remember must still answer `already_remembered` (§5.8).
- One open proposal per question **and source** (a unique partial index): a new Explain replaces the open one, and a memory pre-fill may sit beside it. The same index serves the "open proposals of a question" lookup.
- Status, times and expiry are checked by the database: open has no confirmed or undone time, confirmed has a confirmed time, undone both; an Explain proposal always has `expires_at`, a memory one never; only a memory proposal names a fact.
- `ai_settings` is one row (`id boolean primary key check (id)`), and off always carries its reason and time.
- `memory_facts.created_via` is `remember`, `agent` or `seed`. A fact's people are composite keys to the person's places; that a place is a person is checked by the code that links it, and the readers join `kind = 'person'`.
- Grants follow what each table is for: `ai_calls` is add-only for the owner, only `corrected_at` of a decision changes, people links are added and removed.
- The demo's nightly reset puts the AI switch and consent back to their defaults: a visitor's choice never outlives the night.

**Memory.** `updateMemoryFact` checks the split as a rule's split is checked: whole weights from 0 to 1,000, at least one above zero, 1 to 12 people, each once (`parseRememberedSplit`, pure). Then it checks the ids against the person's places: the person's own, of the right kind, not archived. Setting a split links its people to the fact. A merchant keeps one split; a second is refused in words, as is a split on a fact about no merchant. Changing or clearing a split, and deleting a fact, delete the fact's **open** memory proposals, since their drafts show the old split; B2 makes fresh ones on the next write. A confirmed proposal stays, with the fact link gone. A stored split whose ids no longer read as a category and people (it cannot pre-fill) lists as no split rather than failing the list. Delete is idempotent for a deleted, unknown, malformed or foreign id alike.

**Start over and Delete account.** Every new owner table is wiped by Start over and cascades with the account. In Start over's lists they sit under "Questions and rules" for now; phase C gives remembered facts their own words and count, which the owner chooses (docs/ai.md §13.11). The admin and spend tables belong to no owner (`WORKSPACE_UNOWNED_TABLES`, the RLS suite's `SYSTEM_TABLES`). `ai_spend_daily` and `ai_daily_stats` reference no user, so they survive any deletion.

**The app API's `/v1/me` keeps its current body** until the iPhone side's AI wrapper PR adds `aiEnabled` and `aiConsent` to its models, its fixtures and the route's `profilePatch`. `access.getProfile` and `updateProfile` carry the fields now, for the web's `updateProfileAction`; the app API's `GET /v1/me` leaves them out (`profileWithoutAi`) and its `PATCH /v1/me` refuses them with 400 (`profilePatch` is a strict object), as its 409 `ai_unavailable` mapping waits for the same PR. Serving them now would fail NettKit's contract round-trip test (its `ProfileView` has no such fields) on a required check this PR does not own.

**Tests that change Nett's global AI state live in one file** (`packages/server/test/db/ai/gate.test.ts`). It snapshots and restores the settings row and the spend table around each test, because files run in parallel against one database. No other file may assert an enabled gate.

**What it costs:** columns and tables with no behaviour for a phase or two, which B2 and B3 must honour as written, or change by a migration and a decision; and a second place (`ai_settings`) for one of the owner's open proposals.

## D-122 AI phase B2: proposals checked by code, a model call outside every transaction, and memory that never offers a stale pre-fill

Phase B2 of AI questions and memory (D-117, D-121, [docs/ai.md](ai.md)) builds the explanation call and everything around it. The model is OpenAI's Responses API with a strict JSON schema, through `fetch` only, behind `AiModelPort` (`packages/server/src/ai/openai.ts`). Code builds the request, checks every answer and writes the drafts. It is never called in CI or in tests: there is no key, and tests pass a scripted model. B3 keeps the category call: the adapter's `decideCategory` refuses loudly until then, and nothing calls it.

**What is sent is built and cut in one place.** `buildExplanationRequest` takes what the use-case read and gives the request with refs (`t1` the payment, `t2`… the window, `p…` people, `c…` categories). The ids stay on the server, and a ref the request never sent maps to nothing. Bank transfer references and uncategorised bank descriptions without a merchant are replaced with generic descriptions before the request is built. Descriptors, labels, facts and automatically supplied follow-up prompts pass through one scrubber. It replaces masked numbers, grouped numbers of at least seven decimal digits, and runs of five decimal digits with `#`. It matches Unicode digits and recognises punctuation, whitespace and invisible formatting between groups. It also removes matching whole words of at least three letters in the owner's display name from those fields. A bank can print an account holder's name in a form Nett does not recognise, such as initials or a shortened name. The person's own explanation and answers travel as written once Nett rejects recognised pasted bank alerts, one-time codes and explicitly named bank identifier or balance fields. Amounts are written and read with `money.ts`. The window's bounds, the facts' cap, the timeout, the model and the prompt version are config (`EXPLAIN_SETTINGS`), and the request is cut to them whatever the query returned. A property test holds the payload: no field outside the type, no five-digit run, no account number from any transaction.

**The answer is untrusted twice.** The decoder holds it to the schema again in code: anything else is malformed (`invalid_output` in the log, `outage` for the person), never repaired. The validator then checks what the values mean (§5.3), and a check that fails asks one follow-up in code's own words; a ref never sent refuses the whole answer. The model's own question counts only after every check has passed. Drafts, the remember offer (its merchant is the payment's own, never the model's text) and its weights come from code (`drafts.ts`). Explain reads money out only: money in is refused before the call, as who sent it is already among the question's options. So is a payment filed in part (some lines filed, some open): a proposal files the whole payment exactly, and no remembered split pre-fills one either. `fileExactly` refuses `stale` as a backstop when the parts no longer add up.

**No transaction is open across the model call, and every call leaves its trace.** Explain and Answer each run three steps:

- a short transaction: the question, the gate, the states the fingerprint is taken from, and the rate, which reserves the call's `ai_calls` row;
- the call, with no connection held;
- a short write transaction: the proposal and its `ai_calls` row.

The spend is recorded last, in its own transaction, because `nett.ai_record_spend` locks the day's row until its transaction ends. A test in gate.test.ts holds two explains inside the model at once while probing that neither the spend row nor the settings row is locked. A failed call, an answer the validator refuses and a write refused because the question closed meanwhile each still settle their call's row and record its spend. Each use-case call audits itself once under the caller's action, with counts and enums only. The gate and the spend are seams (`ExplainDeps`), so only gate.test.ts touches Nett's global AI state.

**The rate counts calls in flight.** The pre-call transaction takes a per-owner advisory lock (`pg_advisory_xact_lock`), counts the hour's `ai_calls`, and inserts the call's row before the model is called: outcome `outage`, `error_code` `in_flight`. Calls made at the same moment queue on the lock and see each other's rows, so 30 an hour holds. After the call `nett.ai_settle_call` settles that row once, only the signed-in owner's, only while it is in flight. It refuses `in_flight` as a settlement result. A crash can leave an unsettled row that costs nothing and still counts toward the hourly rate. Outage counts and panels must exclude `error_code = 'in_flight'`. The global cap is checked before a call and recorded after. Concurrent calls can overshoot it by at most their own cost, which the rate bounds per person (at most 30 calls in flight).

**A call that may have been billed is counted.** A timeout or network failure that may have reached OpenAI, or a successful HTTP response with invalid or missing usage, records a pessimistic cost: input tokens as the request's bytes over 3, and every output token it was allowed. Its `error_code` ends in `_estimated_cost`. An HTTP error, an abort before fetching, and a fetch failure that proves the request was never sent cost zero. The adapter refuses redirects so the body only goes to the configured endpoint.

**The runtime stays off while the disclosure or rates are unverified.** The 7 December delegated approval requires the live adapter to refuse an unapproved disclosure, unverified rates or an unpriced model, even if a key is configured. The test double still exercises the downstream gate and deterministic proposal paths.

**Fingerprints decide `stale` and "touched".** The subject fingerprint covers each payment the drafts change (its non-money lines, kind, rule, links, questions and void flag) and every place they name. It is taken from the states read before the call, so a change during the call refuses Confirm. A statement clearing a bank line changes none of it. After Confirm each entry's state is stored: a created cash entry keeps its D-070 version, so Undo refuses exactly as undoEntry does; a changed payment keeps its classification state, so a new link is `linked`, a void `already_void` and anything else `changed`.

**One lock order for every AI write**, the engine's own (`ai/locks.ts`):

1. payments (transaction rows, id order), then a cash place's count lock where Undo takes one;
2. their questions (id order);
3. memory facts (id order);
4. proposals (id order).

Each path follows it:

- Confirm locks the payments and every question about them before the question's proposals.
- Undo locks its entries, the cash lock, their questions, then the proposal.
- Explain's write locks the payment and the question before replacing its open proposal.
- Remember locks the payments of the merchant's open questions, those questions, the merchant's facts, then its proposal. It refreshes pre-fills only for matching questions it locked that are still open.
- Deleting a fact locks the fact before its pre-fills.
- Editing a fact locks the fact, then the merchant's other split, then the pre-fills.
- Answer locks only its proposal.
- The memory-proposal refresh runs inside a write that already holds its payments.
- The sweep takes only rows nobody holds (`for update skip locked`, id order): it never waits, never deadlocks, and a held row waits for the next tick.

So no two of them wait on each other in a circle. A test forces Remember against a Confirm of the pre-fill it replaces.

**Confirm is idempotent before anything else.** A confirmed proposal returns its stored `ConfirmResult` before the version, the follow-up, the fingerprint or the question are looked at: the iPhone app confirms again after a lost answer. Confirm locks in the engine's order: the payments (id order), then every question of the payments, then the answered question's proposals (id order). So two Confirms on one question (an Explain and a memory proposal) cannot deadlock when one closes the other, and neither can a Confirm and a write that refreshes the payment's memory proposals. A confirmed proposal is marked so before the hooks run, so that refresh never takes it for an open one. It writes each part as exactly its amount, through the engine's own line replacement (`fileExactly`). It stamps `classified_via` (`answer`, or `agent`) and saves no rule.

**Remember replaces, it does not merge.** A split for a merchant that already has one deletes the fact that held it, with that fact's people links and open pre-fills. The result names the deleted fact (`RememberResult.replaced`, an addition to the contract). Merging would keep people the person no longer named: from "Ama and Kamal" to "Ama", Kamal stays linked to nothing about that merchant. A stored split that no longer reads (shown as no split) never blocks a new one: setting a split clears it, so what the person sees is what holds. A readable one blocks an edit, and the refusal names the fact. The owner's database role may update only a fact's words, its split and the time (a new migration): the original words never change.

**A stale memory proposal is never offered.** A card shows a memory proposal only while its fingerprint matches the payment as it is now. That is the check Confirm makes, done read-only, so it holds even though Confirm's refusal rolls back. On top of that, `afterPosted` (the hook every write that changes a transaction runs) rebuilds a payment's open memory proposals as a new version, or removes those that no longer apply. Between writes nothing stale shows; after a write the pre-fill comes back current. On a memory proposal, `stale` says the payment changed since the usual split was filled in, not "explain it again".

**The sweep is one function across owners, through `system.ts`.** `nett.ai_sweep_proposals` deletes expired Explain proposals and open ones whose question closed, and clears a confirmed proposal's words, answers, model output and offer after `AI_POLICY.wordsClearedAfterDays`. The hourly tick runs it once, for every owner, or only the owners a manual run (or a test) names, so tests sharing one database never sweep each other's rows.

**Question cards carry the AI fields now; the app API strips them.** Every server card has `provenance`, `preselectedOptionId` (paired, as the database checks; `none` until B3) and its shown memory proposal, MCP's included. The app API strips the three fields from its cards (`cardWithoutAi`, `queueWithoutAi`) until the iPhone side's wrapper PR adds them to its models and fixtures, as it does for `/v1/me`.

**MCP.** Five tools (25 in all). Explain and Answer run outside `audited`, given the function's model ports (built from `OPENAI_API_KEY`, none without it: the gate then says `off`). A tool error names the AI reason or the refusal.

**What it costs:** a fingerprint read on every card with a memory proposal, and one indexed lookup in `afterPosted` for every write. Draft model prices the owner must check, since the cap counts with them. And a contract addition (`RememberResult`) the iPhone side decodes in its wrapper PR.

## D-123 The profile says whether the consent counts and names the current disclosure, and the demo's AI settings are fixed

An installed iPhone build judged "agreed to the current disclosure" by the version built into it. The version changes at least once, when the owner approves the draft words. After that, an older build gets the switch wrong both ways:

- it shows AI on when the person's consent is to the old version, so AI is off on the server;
- it shows "Off until you agree" when they agreed again on the web, so AI is running. It then can't send Off, and its Agree sends the old version, which is refused.

The web is deployed with the server, so it never lags. Native builds do. Comparing the consent with a version from the server isn't enough either: the gate also counts no consent at all while people who signed up before AI need no notice (`AI_POLICY.existingPeopleNeedNotice`, an open owner proposal). Flipping that one flag would bring the same mismatch back.

- **`AiProfileFields.aiConsented`** is the gate's own verdict on the consent. `consentCounts` in `ai/consent.ts` is the one rule, and both the gate and the profile call it. A unit test checks that they agree for every version and both settings of the open flag. Clients read "agreed" from this.
- **`AiProfileFields.aiDisclosureVersion`** is the version the server holds as current (`AI_POLICY.disclosureVersion`). A client whose own disclosure is another version can't show the current text, so it asks for an update instead of offering to agree. Outside the demo, Off can always be sent.
- **The demo refuses AI changes.** A patch that changes `aiEnabled` or records a consent in the demo is `permission_denied` ("AI settings are not available in the demo workspace"). The demo is one workspace every visitor shares, and AI is off there (D-117). The server accepted these before, so one visitor's agreement showed for everyone until the nightly reset.
  - The write's own `where` is the check, so no demo flag set mid-request can let a change land. When it refuses, the error is `permission_denied`, and nothing in the patch is written. The demo's DB tests go through that path.
  - Other profile fields still change there, and the nightly reset still restores the AI defaults.
  - The web shows the server's words for the refusal.
- **The app API** strips both fields with the other AI fields (`profileWithoutAi`) until the iPhone's wrapper turns them on. A unit test checks that every AI field is dropped and nothing else.

**What it costs:** two more fields on every profile, and a demo that can't show what agreeing looks like.

## D-124 AI release conditions, then Capture and recurring detection

Accepted on 7 December 2026 through delegated orchestration, applying the 4 December Nett product decisions and the instruction to finish the approved sequence. This records the delegated resolution of the draft items in [the AI design](ai.md#15-release-decisions). The sequence is AI questions and memory, then Nett Capture and merchant logos, then cautious recurring detection. Implementation and release evidence are tracked separately.

- Existing signed-in users see the one-time disclosure and explicitly agree to the current version before live AI. The public demo permanently disables model calls and still allows deterministic remembered proposals. Agent-only answers, confirms and rules stay out of trusted human history. The model may pre-select an option when it thinks a person may be involved. A model proposal involving a person, split or link needs validation and confirmation before it changes the ledger.
- Explain and Answer share a 30-call rolling hour per person. Clear the words, follow-ups and model output from confirmed proposals after 30 days. Keep the deterministic drafts, Undo information and audit records. Use **What Nett remembers** across surfaces.
- Admins see aggregate results and redacted health figures. Support access would need an explicit per-user grant, an audit trail and a maximum duration of 72 hours. The support grant remains a design for a later release.
- USD 5 per Asia/Colombo day is the provisional maximum in code. Exhaustion latches the switch off for manual review and re-enable. A new day rolls the counters only. Live use requires separately authorized spend, an approved disclosure and a verified price for the configured model and endpoint.
- Publish one reviewed disclosure across web, iPhone, Privacy and MCP. It must explain confident category auto-filing, the exact changes that need Confirm, and the possibility that cleaned bank descriptions still contain names. Explain and Answer intentionally carry the person's own words and relevant people and memory. [The payload contract](ai.md#4-what-goes-to-openai) pins the excluded fields.
- Capture's Bank SMS section and merchant logos follow the [Capture contract](capture.md). Start logo resolution with the merchant's verified App Store seller, then a first-party website icon, then its favicon. Keep vetted copies and route ambiguous matches to admin review.
- Recurring detection follows the [recurring contract](recurring.md). Evidence must support a subscription or fixed recurring charge. Irregular, consumable top-ups are excluded.

The reviewed disclosure copy, production inference and TestFlight distribution each have their own release authorization. No new paid calls were approved in this decision.

On 9 December 2026 the owner approved the exact **How Nett uses AI** wording from `a04a4ac4` for web, iPhone, Privacy and MCP. Its consent version is `2026-12-09`. Individual consent still requires an explicit agreement to that version. The iPhone requests `capability=ai-settings-v1` on GET and PATCH `/v1/me`. Clients without that capability keep the existing response and strict PATCH schema.

## D-125 One manual APNs sandbox test holds its binding during delivery

The owner can opt one development-signed iPhone into a single test through the Production web dispatcher. The APNs key is Sandbox and Topic Specific. The request must be authenticated and armed for the exact owner, registration, and sign-in. It sends fixed text to Apple's sandbox and has zero expiration.

The attempt commits first for replay protection. The sender rechecks the live binding and holds its existing owner, token, and sign-in locks while the HTTP/2 request runs for at most ten seconds. This is a narrow exception to external IO after commit. It serializes the test with sign-out and token takeover without changing routine outbox delivery. Apple acceptance and recording the result are separate. Neither a rejection nor an uncertain result deletes the registration or retries the test.

See [architecture §7.3](ARCHITECTURE.md#73-writing-rules-for-use-cases) and the [iPhone push runbook](ios/PUSH.md).

## D-126 The floating iPhone navigation has no backdrop

The owner clarified on 9 December 2026: “Don’t make it blur or add fades behind the bottom navbar.”
This withdraws the earlier proposal for a longer fade and supersedes that part of the spacing
brief. Keep the area around the controls clear of blur, fade, gradient, scrim and tint. Keep the
system glass material and continuous slide inside the native tab control. The detached Add
button opens the sheet and shares the tab group's vertical centre.

The scroll viewport ends above the measured navigation row so all four tab roots and every
pushed screen can scroll their last content fully into view. See the
[iPhone navigation contract](ios/ARCHITECTURE.md#101-navigation-owners-decision-the-webs-phone-navigation-natively).

## D-127 Routine APNs uses the existing outbox for one approved sandbox binding

The owner authorized routine alerts for the opted-in development iPhone on 9 December 2026. The web runtime pins the approved owner, registration and sign-in. The development entitlement and the Sandbox, Topic Specific key for `com.arnoandco.nett` define the transport.

Reuse the notification kinds, payload rules, scheduling and one-day outbox lifetime. The activation instant admits new alerts to APNs while web uses its existing eligibility. The dispatcher commits the APNs attempt before provider I/O and revalidates its outbox lease, exact registration and live sign-in before sending. It holds the existing owner and token fence for the bounded send. A known retry response or a pre-send signing failure reopens the attempt. First-success settlement and the same outbox serve both web push and native APNs.

See the [iPhone push runbook](ios/PUSH.md) for rollout and disarming.

## D-128 Bank feed observations have separate provenance from statements

The owner chose an MCP reconciliation boundary with bank access outside Nett. Preview leaves the ledger, provenance and access metadata untouched. An apply uses the same authenticated grant and exact proposal fingerprint in one owner transaction. Canonical event links preserve the original transaction evidence. Each capture records all its row occurrences with an immutable batch receipt for recovery after an ambiguous response.

An independently identified booked event can post a genuinely missing movement or link to one existing movement. Shared account posting locks and source evidence keep a concurrent or delayed SMS from double-posting. The ledger retains the existing estimated and agent contracts. Uncertain matches and contradictory statements hold for review. Only the original statement importer confirms entries and advances verification. See the [MCP contract](bank-feed.md).

**Identity is the connector's opaque `eventId`, and nothing else** (Anik, delegated engineering; owner may override). One bank reference usually groups several distinct purchases on one effective date, sometimes a purchase and a withdrawal or a return, so a reference is never an identity. The connector supplies an opaque `eventId` from a versioned normalizer, and there is no server-side group or role identity. Nett never derives or enforces a group or role identity, and gives none a meaning: no group sums, no principal-plus-fee rule, no account chosen by role. Two different `eventId`s with identical facts stay two movements; the same `eventId` with changed facts holds (`known_event_conflict`).

**One duplicate rule, the statement matcher's.** A feed create, a later SMS and a manual add ask whether a line could be the same movement with `estimateMode`, the scoring `matchEstimates` uses: same sign, then equal, a foreign-currency estimate within 5 % at name similarity 0.6, or within 10 % at 0.8. An unknown or empty description counts as a possible match, so it holds and never creates. A foreign-currency SMS holds against any same-sign feed posting in the window. Two same-day movements whose exact sum is an existing line hold in every direction, in one capture or across two; that is the only fee logic. One gap matches the statement matcher's own: a foreign-currency SMS estimate first, then a feed row more than 5 % away from it or with a name below 0.6, posts the movement a second time, as the statement would; the never-posted question catches the estimate once a statement arrives.

**Holds are visible, and a person can get past one.** A held SMS stays out of the ledger and appears in the review queue (`heldMessages`, the 20 newest of the last 31 days; D-134 counts the days from when each was held) with what happened and what to do. It leaves the queue as evidence of a payment only when a feed posting or link, or a manual add, records it: exactly one payment passes the SMS join's exact test (amount, day, and its merchant when it names one) among the join's candidates (the account's feed postings in the window without SMS evidence) and the new payments, and it is a new one. That is the join's exact test and candidates, not its whole decision, deliberately: the join also holds when another posting merely could be the message, which is usually why it was held, so the whole decision would never let "add it by hand" clear the hold. A read cut off at its limit holds, as the join does. Messages are taken oldest first; a settlement or a receipt never takes one. Voiding or undoing that payment, on any client, or a first statement replacing the typed starting balance it settled into, gives the message back to held, takes its SMS off the voided entry and audits it; the person's Undo of their add is never refused for it. A likely duplicate manual add or savings move is refused with the existing postings (`bank_feed_duplicate`, named in the message). The words say only what happened, the same for every client, and each client offers its own way past: `confirmNotDuplicate`, sent only after the person has seen them. A feed posting that came without a description has no name for these checks, so it cannot rule a match out, and gives no rule or question group. A person-facing dismiss of a held message can come later. Feed postings and the SMS that join them run the posting hooks quietly: pay cycles, group keys and memory, never a push or an AI job. Undo refuses a feed-linked entry as `bank_message`.

## D-129 Safe to spend: the last payday's pay, less bills and savings, to the next payday; nothing before a payday

**The owner's rule (9 December 2026).** Safe to spend divided all the person's money, savings included, by 30, and the owner found that ridiculous. The rule: take the last payday's income, subtract the upcoming bills and the savings target, and spread what is left over the days until the next payday. Show nothing until Nett has seen a payday. Only accounts the person marks as spending money count; savings accounts are left out.

**The interpretation.** _Anik, delegated engineering; owner may override._ [§5.8](ARCHITECTURE.md#58-payday-cycles-and-safe-to-spend-planning) has the formula.

- **Both limits, the smaller wins.** `available = min(pay left, spending money − upcoming bills)`, shared over the days to the next payday and truncated toward zero. Pay left is income less savings (proposed or confirmed), the plan's set-asides ("Reserved each cycle"), upcoming bills and what was spent before today. Both sides are taken at the start of today, so today's spending comes off today's share once and the existing "over today" line still works.
- **Upcoming bills** are confirmed recurring charges ([recurring](recurring.md)) with an estimate from today up to the day before the next payday. A weekly charge counts once per week in that window. Nothing unconfirmed counts, and nor does a series detection no longer sees. A charge due on payday itself is left to the new pay.
- **A late bill counts until it is paid** (delegated decisions, below), even when it was due before this payday: it was never paid from the last pay.
  - **A day or so late** (within the 1 to 3 days detection allows): detection still expects the series. Its latest passed estimate counts beside the ones to come.
  - **Later than that:** detection no longer expects the series (it has lapsed). For a series the person confirmed, it keeps the estimate the series missed (`lateSince`). Safe to spend walks the series along its own schedule from there: each paid date, early or late, steps on to the next estimate, never to a date a period after the payment (an engineering call, below).
    - **At most two periods back:** the walk starts at the missed estimate, or, when that is older, at the latest estimate whose following charge was due before today. Nothing older can count, and an unpaid one there still reads the series as stopped, so older ones are taken as paid (an engineering call, below). A series paused for a while and paid again counts again. A skip older than that is taken as a skip: payments since read as their own, so a bill counted only because a payment just before a date might be the skipped one's, paid late, stops counting once the skip is two periods old. Counting it longer would mean reading back to the skip, however old, while the statement is late.
    - **A late statement is not a missed payment:** detection reads only cleared statement rows. If every missed date was paid by SMS, by hand or through a feed, the series is current again and its coming estimates count as usual.
    - **A skipped date is not a miss:** an unpaid date is skipped, neither a bill nor a stop, when a later date on its schedule was paid on or after that date (a biller's free month, say), or when the date after the following one was paid early (two dates missed, then paid again just before the next). The walk goes on from there. For the following date, only a payment on or after it shows a skip. One a day or two before it may be either date's, so it never ends the series either: until that date it pays it early and the missed one still counts; once that date has passed, it is the missed one's, paid late, and that date counts as unpaid. Two such payments (catching up) are one of each, before that date passes as well. (An engineering call, below.)
    - **Otherwise the first date still unpaid** counts, and so do the series' coming dates before payday (an engineering call, below), until a payment for it posts or the date the following charge was due has passed. Then the series reads as stopped and none of it counts, so a cancelled subscription counts for one period at most, not forever.
    - **Counted once either way:** paid, the missed date is spending and the coming dates keep counting on their own; shown on a statement, the series is current again and only its coming dates count.
  - **Unconfirmed patterns** never count; a lapsed one is not even suggested.
  - **Known limits:**
    - A payment is matched to its bill by merchant and exact amount. A bill paid at a new price is not matched, so for a missed charge it is counted both as the bill and as spending, until the following estimate's date at most.
    - The walk steps a month on from a date (a 31st becomes the 28th or 30th) rather than following detection's own anchor and month-end schedule. A series anchored on the 31st that missed 28 Feb reads as stopped after 28 Mar instead of 31 Mar.
    - A biller that really moved its date (charging later than detection's estimate, every time, while the statement is late) is read late each period, so its bills count on the old dates, a few days early, until a statement lets detection fit the new date.
- **A bill is counted once, whenever it is paid.** A purchase with the same merchant and amount, from the cadence's tolerance before an estimate, or any day after it up to today (before the following charge's own window), is that bill's payment, and each purchase pays one bill. That includes a bill paid a day or two before payday: it was the last pay's spending, so it is not counted again as a bill in the new cycle.
  - **Paid before today:** it is in spending already, so the bill no longer counts.
  - **Paid today:** the bill still counts today, and that payment's transactions (`paidTodayIds`) are taken out of today's spending. Their whole outflow goes back on the spending-money side, split or project-tagged alike, because the bill counts it whole. Tomorrow it is simply spending. This holds when detection has already seen today's payment too (a statement covering today, imported today): the charge's latest evidence is that transaction.
  - **Why:** without this, a bill paid on its due date came off today's share as well and read as "over today" (found in review).
  - The cycle's `spentToday` and `spentPersonal` still show what was actually spent.
- **Set-asides stay** as their own line in pay left, as before. They have no due date, so they do not reduce the spending-money side. A bill the person both reserved for and confirmed as recurring counts twice. That is a question for the owner.
- **No payday seen, or the last cycle is stale:** no number (`state: no_payday`). The 30-day share is gone from the maths. When Nett did see a payday, but its cycle ended more than a cycle ago, the line says "No recent payday", never "No payday seen yet". A late payday, up to one cycle length, keeps the last cycle with one day left, so what is left is today's limit, as before. Only bills due today count then, besides a late one. On that last day, "over today" says the cycle has no days left to make it up, not that the rest of it shrinks.
- **Spending money** is the existing `is_spendable` switch ("Counts toward Safe to spend" on the iPhone, now on the web too, cash included: Settings lists the cash wallet with its switch, as the iPhone's account form does): a new bank account, cash wallet or wallet starts on; cards never count but what they owe always comes off. The account the plan saves into is switched off when it becomes the destination, unless the person set its switch themselves (`spendable_chosen`, new). Nothing switches an account back on but the person.
- **The migration's one-time switch-off is recorded.** `nett.stop_counting_savings_destinations` switched off every account a plan saved into (savings on, switch not set by the person) and wrote one `system.spending_money_off` row per account to that person's activity. Only the admin role can run it (`postgres`; no app, signed-in or API role), because with no owner it rewrites everyone's accounts; the migration refuses to run it under a role that does not bypass RLS, where it would silently match nothing ("Nett stopped counting an account toward Safe to spend, as savings move into it"; the account's name is in the row's detail). To reverse it:

  ```sql
  update nett.accounts a set is_spendable = true
  from nett.audit_log l
  where l.action = 'system.spending_money_off' and l.actor_type = 'system'
    and l.detail->>'reason' = 'savings_destination' and l.target_type = 'account'
    and l.owner_id = a.owner_id and l.target_id = a.id::text
    and not a.spendable_chosen;
  ```

  The reverse writes no activity row of its own.

- **Today's spending is put back once, and only as spending.** The start-of-day figure is the spending money now plus each of today's transactions' effect on it, cut to what it spent (`spendingMoneyAtStartOfDay`):
  - **Net no more than what it spent:** its effect goes back whole. A purchase goes back whole, and money moved between counted places, such as an ATM withdrawal from the bank into cash, nets to its fee.
  - **A larger net is cut to what it spent:** a transfer to savings puts back its fee, not the money moved, and a payment split with a friend puts back only the person's own share.
  - **Money that came in puts nothing back:** money moved in from savings, or out of a card's credit, with a fee leaves the fee to today's spending, which counts it once; the fee was not paid from spending money. A refund takes back what came in, up to the refund.
  - **A card counts only for what it owes, whatever number of lines it has today:** its balance at the start of the day is its balance now less today's lines on it.
    - Together its purchases count for the debt they made: they give up what the credit it held at the start paid for, as credit is not spending money.
    - Together its payments count for the debt they cleared: they give up what went into credit it still holds. That is money leaving spending money, like a transfer to savings, so a payment that leaves a card in credit puts back only its fee.
    - Each side is split over its lines in proportion, so the order the lines came in never changes the figure, and the two sides add up to the change in what the card owes.
- **Unknown is not zero.** Until one spending bank account or wallet has a known balance (a statement or a typed starting balance, B1), the spending-money side is skipped and the pay alone sets the number. The cash wallet alone does not count, because it reads zero until it is counted. Otherwise a new user with SMS-only accounts would read "used up".
- **Whole rupees, cut down (the owner, 9 December: "cents on an estimate is false precision").** The daily share and today's figure are whole currency units. They are cut down toward zero, never rounded to the nearest. That is an interpretation: a share rounded up could promise money that is not there. Core does it once (`truncateToWholeMajor`, by the currency's exponent, so it is right for JPY and KWD too). The contract carries the cut value, so the web and the iPhone show the same number. "Over by" stays exact: it is real spending measured against the whole share. The other amounts in the explanation (what is left, the bills) stay exact too. If the owner meant the nearest rupee, only `truncateToWholeMajor`'s callers change.
- **No payday, no placeholder.** Before a payday, Home shows one line and no number, not even a dash (it read as a broken skeleton bar). Someone who has added any bank account, card or wallet is never asked to add one, even when Nett knows it only from SMS; the old check asked anyone without a known balance. Only someone with no account gets a different line, and Home's "Add an account" button with it.
- **One line each.** Every state has its sentence (`explainSafeToSpend`): no payday yet (with or without accounts, or none recent), normal, limited by the spending accounts, over today (with days left or on the last one), used up (by the pay or by the accounts), payday late. When something is left but less than one whole unit a day, the line says "Less than Rs 1 a day", not "Rs 0 a day". The words are drafts for the owner.

**Delegated engineering decisions.** Five of the owner questions in the pull request were settled by delegated engineering, not by the owner:

1. _Anik, delegated engineering; owner may override._ Installed iPhone builds keep the 30-day figure before a payday until the iPhone reads `state` (below).
2. _Anik, delegated engineering; owner may override._ The figure is cut down to whole units, never rounded up.
3. _Anik, delegated engineering; owner may override._ A late, unpaid confirmed bill counts until it is paid; a series that misses a second time is treated as stopped (above). This changed the code: at first a late bill was left out, and then it counted only within detection's 1 to 3 days.
   - A series whose statement is late but whose missed dates were paid by SMS, by hand or through a feed is current again, and its coming bills count.
   - A bill missed before payday and still unpaid keeps counting after payday.
4. _Anik, delegated engineering; owner may override._ Once payday is late, what is left is today's limit.
5. _Anik, delegated engineering; owner may override._ The migration switches today's savings destinations off once, unless the person set the switch, and records each one.

The rest stay open for the owner, with their recommended defaults shipping.

**Engineering calls.** Made while building, not by the owner or by delegated engineering. Each errs toward counting a bill, except in two readings that say so: call 2 stops counting a bill once a skip is two periods old, and call 4 reads two payments just before a date as catching up. Both are listed for the owner:

1. _Engineering call; owner may override._ A lapsed series steps on from each estimate, not from its payment, so a late payment does not move its dates (a payment is still matched any day after its estimate, before the following charge's window). Stepping on from a late payment could count a bill already paid, miss the real next one, or push it past payday.
2. _Engineering call; owner may override._ The walk reads a lapsed series at most two of its periods back and takes older estimates as paid (above). A series paused and paid again counts again, and one cancelled years ago still reads as stopped. A skip older than that is taken as a skip: payments since read as their own, so a bill counted only because a payment just before a date might be the skipped one's, paid late, stops counting once the skip is two periods old. Counting it longer would mean reading back to the skip, however old, while the statement is late.
3. _Engineering call; owner may override._ While a lapsed series' missed date is unpaid, its coming dates before payday count too, not the missed date alone. A live series is never left without its coming bills; one that stopped counts for one period at most, then reads as stopped.
4. _Engineering call; owner may override._ An unpaid date does not stop a series its payments show alive: an unpaid date is skipped, neither a bill nor a stop, when a later date on its schedule was paid on or after that date (a biller's free month, say), or when the date after the following one was paid early (two dates missed, then paid again just before the next). A free month does not hide the series' next bills. Without such a payment, a second miss still reads as stopped. For the following date, only a payment on or after it shows a skip. One a day or two before it may be either date's, so it never ends the series either: until that date it pays it early and the missed one still counts; once that date has passed, it is the missed one's, paid late, and that date counts as unpaid. Two such payments (catching up) are one of each, before that date passes as well. Each way, the reading that counts a bill wins, except for those two payments: if one of them was a duplicate charge rather than catching up, one bill is missing for the days of tolerance before that date.

**The contract is additive.** `SafeToSpend` gains `state` and `upcomingBills`; no field is removed or retyped. `today` is zero before a payday and must not be shown; `provisional` stays true there. `cycle.remaining` is now what is left of this cycle under the new rule. Installed iPhone builds cannot hide the figure when there is no cycle: their Home shows `today` over "Rs X to spend · no payday yet". So the app API sends them the wire they decode (no new fields, frozen fixtures unchanged) and, before a payday only, the 30-day share they already explain ("Shared over 30 days until Nett sees a payday"), from spending-money accounts only. It goes once the iPhone reads `state` (`safeToSpendForInstalledApp`, `packages/app-api/src/views.ts`).

**Cost.** Home and Plan run recurring detection once per read when anything is confirmed (one statement-history query), one query for the purchases the bills can need, and one more small query for today's spending per place. The purchase read starts at the oldest estimate a confirmed series still settles, less its tolerance (`billsReadFrom`): a current series' next date, or a lapsed one's walk start, at most two of its periods back. So a subscription cancelled years ago costs a few weeks of purchases (a yearly one up to two years), not the whole history detection reads.

## D-130 One catalog of banks, card networks and wallets, on one tile, with the same features for every bank

The owner decided on 9 December 2026, after seeing the iPhone app beside the web. This supersedes D-050's badges, raster cap, monogram rule and tile; the rest of D-050 stands.

**One catalog.** `packages/core/src/institutions.ts` is the one list both apps read: the web directly, the iPhone through `GET /v1/institutions` and the generators in `apps/ios/scripts/`. The first 32 rows (29 banks, 3 wallets) are the ones installed iPhone builds know. New rows only ever go after them.

**Card networks are rows, catalog-only for now.** A new kind, `card`: American Express (`amex`), Mastercard (`mastercard`), UnionPay (`unionpay`) and Visa (`visa`), with their logos. The endpoint sends them additively. Installed builds decode `kind` openly (`InstitutionKind.unknown("card")`) and list only banks and wallets, so they skip the new rows. No kind of place can pick them yet.

**A credit card names its bank, not its network.** Core's `institutionKindsFor` decides which institutions each kind of place picks from. The web, the server (`assertInstitution`) and the iPhone all read it:

- a bank account picks a bank;
- a credit card picks its bank, as before;
- a wallet picks its provider;
- nothing picks a card network.

Routing keys on the bank code. Engine code matches `bank_code` against parser codes, and card endings are unique per bank. A card filed under its network would lose its bank's SMS and statements without a word. Re-filing a working card under a network would move its aliases with it. So the server refuses a card network on every place, on create and on update. The card rows wait for the owner's choice between showing a card's network as a separate, optional field beside its bank, and not showing it at all. The web and the iPhone match: neither offers a network.

**One tile.** Every mark sits on the same tile, the same in light and dark: a logo, a monogram, or a place's glyph (the cash note). The numbers live in `packages/core/src/institution-tile.ts` (`INSTITUTION_TILE`); the web draws from them directly and the iPhone mirrors them.

- **Plate:** white (`#FFFFFF`), with a hairline (`#D9E2DC`). Letters and glyphs are Nett's ink (`#0E1A14`, 17.9:1 on white) in both themes.
- **Size:** 40 px on the web, 32 pt on the iPhone (scaled with Dynamic Type there). Corners are 22% of the side.
- **Logos** keep their aspect ratio inside a 12% margin.
- **Letters** are 38% of the side, three of them 75% of that, on one line. **Glyphs** are 50% of the side.

This is the iPhone's interim treatment, kept because logos are drawn for white. It replaces the web's monograms on a grey tile beside logos on a white plate. The one change: the ink is Nett's `#0E1A14`, the web's light text colour, rather than iOS's pure black.

**Monograms: at most three letters, always one line.** The short code when it has at most three letters, else the name's initials (minor words skipped, at most three), else the short code's first two letters. Letters are counted as people see them. `DFCC` no longer wraps: it becomes `DB`. This is the iPhone's rule; the web's four-letter rule is gone.

**The same features for every bank.** The web's picker shows the name only, with no short code and no "Manual" or "SMS + statements" badge. The accessible name is the name. Search still matches short codes and aliases. D-050's "Badges never overclaim" falls away: nothing claims anything now.

**`support` is deprecated, not removed.** `GET /v1/institutions` still sends `support` (and every other field) unchanged, because installed iPhone builds decode it. It goes only when no supported build reads it. A unit test holds the endpoint to its fixture, byte for byte.

**Logos.** The raster cap rises from 80 px to 256 px: the iPhone draws a 32 pt tile at 3× (96 px). A raster mark must be square and at least 180 px; otherwise an SVG. `scripts/logos/import.ts` refuses anything else rather than crop, pad or blur it. The sourcing order is the owner's:

1. The company's App Store icon, from its verified seller.
2. Otherwise its own SVG or `apple-touch-icon`, from its own domain.
3. Otherwise a monogram.

Sources are in `docs/brand-sources.md`. On 9 Dec 2026, 25 of the 36 rows have a logo, 16 of them App Store icons, and 11 have a monogram. Five banks whose old marks were 80 px favicons or wide lockups now show a monogram: HDFC, Pradeshiya Sanwardhana, Sanasa, State Bank of India and SMIB. Bank of China gained a logo. MCB's App Store icon carries its tagline, so its mark comes from MCB Bank Limited's own domain instead. The CBSL lists (as at 1 Dec 2026) still match the 29 banks.

**Dialog Genie is now Dialog Pay.** Dialog renamed the wallet (genie.lk and its App Store app say "Dialog Pay"), so the row's name follows. Its code stays `genie`, and "genie" stays a search term.

**Alternatives considered:**

- **Keep card rows out of the endpoint until the app catches up.** Not needed: installed builds decode the kind openly.
- **A credit card picks its bank or its card network.** It was drafted, then withdrawn: routing keys on the bank code, so a card filed under its network silently loses capture.
- **A separate card network on each card, beside its bank.** It keeps routing by bank. It needs a column and a form field, so it waits for the owner.
- **App Store icons edge to edge, with no plate margin.** It would make the icons read as icons. It needs a per-logo field, so it waits for the owner.

## D-131 Learned formats: AI proposes a template, code reads and checks every file

The owner decided on 9 December 2026 that Nett reads statements and SMS from any bank: AI learns a bank's format once, code reads every later file or message in it, and nothing AI produced is written before a deterministic check. The design is [learned formats](learned-formats.md). How it does that, below, is Anik's (delegated engineering; owner may override).

- **The model returns a template, never rows.** It maps columns and labels (statements) or wording and slots (SMS). Code reads every value from the real file with that map, so a model error can only make the file fail validation, never put a wrong amount in the ledger.
- **Code proves which way the balances point from DR or CR markers, or asks once per card layout; never the model.** Flipping every amount and every balance together still chains, opens and closes to the cent, so no arithmetic check can catch a mirrored answer. A bank account's balances are what it holds. A DR or CR printed on a balance decides it. A card's unmarked balances prove nothing alone (a card that prints what is owed and one exported with signed balances look the same, all positive or all negative), so the person is asked once per layout whether the latest balance is what they owe, and the answer is saved with the layout. A model guess that disagrees with what code proved is held; a person's answer is used as it is, and the running balance then refuses a mirrored reading of the columns.
- **The model sees no number and no month or day name.** Every email address, and every number in any script with the rest of the word it is in, becomes `#`; every letter of a month or weekday name in English, Sinhala or Tamil becomes `@`, shape-preserving. Code infers what depends on them (the date format, decimals) from the real file; two date readings that both fit are a question to the person, never a guess.
- **Validation before any write**: every row with an amount is read (a dated payment after an end marker included), dates, the running balance, opening plus movements equals closing, printed totals, and that the signs can be proven at all. A file with no running balance proves its signs only when it prints an opening and a closing balance and money in differs from money out. A failure holds the import with the exact row and difference. **No duplicate-row rule**: a true duplicate already breaks the running balance, so such a rule could only refuse real repeats on one day.
- **A file that names no account is never routed for the person.** Two accounts at one bank share a layout, so the account a layout was learned for is not the account a later file is for. Such a file is held (`account_not_named`, whose words installed apps show) and the person chooses the account; the app API already takes it.
- **Templates hold layout only, per person** in `nett.learned_formats` (owner-only RLS). Labels come only from header cells and cells that label a value (beside it, after its colon or as an amount or date in the same cell, or in a row of labels over values), never a payment's description, a description carried over in any text column, an address or a name; a refused template keeps none of the file's words, except a refusal the person answers (dates that read two ways, a card's direction), kept so the answer needs no second call and stripped once answered or at the person's next learning after 30 minutes. A template matches only the same file type and separator, and later files take their bank from the account. Sharing across people waits for the owner (question 1 in the design); the recommendation is to share only templates promoted into code by review.
- **The plug-ins stay fast paths**, checked first. A file a saved template matches never reaches the model.
- **Behind an off switch tied to the disclosure.** The learning call stays off until the owner approves `AI_DISCLOSURE_FORMATS_DRAFT` and it becomes the current disclosure: the switch is frozen off, and on it still needs an approved, non-draft disclosure that says it covers learning. Off, learning reads, offers, builds and sends nothing, and an unknown file fails as before (the app API's unreadable-file fixture is unchanged). One change reaches every import, switch on or off: a held import that a later import of the same file reconciled is hidden from every list and answers by id with that reconciled import, plug-in banks' holds included, and Start over counts that file once.
- **Same limits as every AI call**: the person's switch and consent, the demo exclusion, the global switch and cap with its latch, the spend reserved before the call and settled after it (an estimated cost for lost calls), a per-person rate, and no transaction held across the call.
- **Photos and scanned PDFs are not in this decision.** They need the real page sent on every upload, with no deterministic repeat: a separate promise, with its own disclosure version and a confirmation on each upload, for the owner to decide in a later change.

## D-132 Learned SMS wordings: the bank's own words prove the direction, and a sender is the person's word

SMS for any bank, the second half of D-131 ([learned formats](learned-formats.md) §3.3, §5, §8.2). How it does that is Anik's (delegated engineering; owner may override).

- **The direction is proven by the message's own wording.** A single SMS has no running balance, so a model that learned a purchase as money in could not be caught by arithmetic. A learned wording is saved only when its literal words say the same direction (`debited`, `used`, `withdrawn` for money out; `credited`, `received` for money in; `declined` for a decline).
- **Masked like a statement.** The example and its sender are masked with the statement mask (email addresses, numbers in any script with the rest of their word, month and day names in English, Sinhala and Tamil). In a learned wording each masked word reads a word of any length.
- **One form for every sender** (`normalizeSender`, core `sender.ts`, pinned by shared vectors): trimmed, upper-cased, spaces, dashes, dots and brackets dropped, a Sri Lankan number written `+94` and nine digits. Plug-in matching, binding, ingest and the app API all compare in it.
- **A bank without a plug-in has no known sender, so the person binds one** (`nett.sms_senders`: their sender, their account; refused in the shared demo). **This amends D-048 in one place:** a number still never vouches for a text by itself, but a number the person bound is their own word that it is their bank's, so its texts are stored and read. Every other unknown sender is still dropped unstored, and a security message from a bound sender is dropped unstored too (`security`, counted).
- **A bound sender's message goes to the account its digits name, else to the bound account.** One sender can serve a bank account and a card; the digits keep them apart.
- **Unsure SMS becomes a question installed builds can answer** (Anik, delegated engineering; owner may override). A message a learned wording matches but cannot read surely, and the example of a wording learning refused, are held with nothing written and, when an amount read, asked as one `sms_unsure` single in the review queue. Installed iPhone builds decode open kinds and actions, draw any single as its prompt, detail and one button per option, and post only the option id, so it needs no app release: options "Rs 1,250.00 out of / into <account>" (`sms_out` / `sms_in`, the account the message names or the bound one first) and "Not a payment" (`sms_dismiss`, not `void`, which installed builds would word as voiding a payment). None is rulable, so a full swipe never answers it (installed iPhone builds still reveal the leading option on a partial swipe, which a tap answers like its button); there is no "Something else". The best guess is the likely account in the likely direction; with no likely account, or no direction (a refund's words say both ways), there is none, sent as an id no option has, since installed builds cannot decode null. The answer posts once through the normal SMS path, bank feed hold included; a second answer is the usual already-answered refusal. **Every unsure message is visible somewhere, or asked:** one with no readable amount has nothing to post, so it stays an unread message, counted by Capture health and offered to learn again, with what was unsure added to its record; never a hold no one can see. Only a clean "not a transaction" (no kind, no slots) is taken as one; an answer that contradicts itself is asked when its slots read an amount, and otherwise stays an unread message like any other. **The amount is what moved, never the balance or a fee:** a wording is never saved, and no question is asked with its amount (every option would carry a guess), when its balance is marked before its amount, when the words just before its amount name a balance (`Avl Bal`), or when a money figure is left over once its account, date, time, amount and balance are read past (counted on the real message, however printed). So a message that also prints a fee is never learned; it stays unread, listed to learn again. Likewise a reference printed right before the amount's currency (`Ref 000111 LKR 5,000.00 credited`) reads as a figure left over: never learned, as before #122 changed the money figures (it fails safe). A refused wording's facts are read by the answer's kind when the bank's words say its direction (and, for a withdrawal, name one), otherwise by the kind the words' direction gives: that kind decides whether its digits are a card or an account. Its question carries a withdrawal only when its words name one, and only then is a withdrawal wording saved.
- **The catalog may name a bank's SMS senders** (`smsSenders`, optional): only ids the bank confirms, owner-verified; none ships, so no one's binding is guessed for them.
- **What is dropped before storage and before the model.** In production the ingest endpoint's `isOtp` is the floor: it runs on the raw text before anything else and its drops are `otp`, uncounted, so a bound sender's footed alert reaches ingest only in the shape `isOtp` already forgave on main ("LKR … debited/credited …" with an OTP-only footer). The endpoint stays plain `isOtp` (engineering call; owner may override). Inside `ingestSms`, a code is dropped first, whoever sent it, before any query (`isCodeForEverySender`). Then each route's drop is one function, `smsDropFor`, pinned by a corpus of every shape found to matter so far (core `sms-filter.corpus.test.ts`): from any sender but a bound one, what `isOtp` drops; from a bound sender, a stricter filter, and nothing it does not catch is dropped.
  - **`otp`:** what `isOtp` drops, unless it is an alert of money that moved whose only code words are a do-not-share warning.
  - **`security`**, counted per phone on Capture health:
    - **wherever a footer was read past, a code standing alone**, `isOtp`'s own forgiven shape included (engineering call; owner may override). Its cost: an 8-digit terminal id under such a footer, as Sampath prints one, drops too;
    - **words that ask for a number the message prints:** the strong ones anywhere (`expires`, `expiry`, `expiring`, `to confirm`, `to approve`, `to complete`, `to verify`, `to authorise`, `received … code`, `do not share`, `don't share`, `never share`, and the same with `disclose`, `reveal` or `give`) beside a code or a labelled identifier; the weak ones (`use`, `valid`, `to be`, `will be`, `shall be`, `can be`, `must be`) only in that number's own sentence (engineering call; owner may override); and a do-not-share instruction in the sentence of any number, the person's own included ('Your reference 000000 — do not share'; engineering call; owner may override). Its cost: the person's own card or account number drops when a do-not-share instruction shares its sentence ('card ending 4321, never share your card details'). A sentence ends at `.`, `;`, `!` or `?` followed by a space or the end of the text, or at a line break; never at a comma;
    - **with no footer, a bare number** (4 to 8 digits only, no label before it) in a message with no past-tense money word in its amount's sentence without a code word between them (engineering call; owner may override). Its cost: a money message with no footer, no such word and a phone number in groups drops too;
    - **a message about** codes, passwords, sign-ins, devices, verification or a blocked card. "Approval code 123456", "PIN verified" and "Verified by Visa" are read past only in an alert whose past-tense money word (`debited`, `credited`, `spent`, `paid`, `withdrawn`, `charged`, `used`, `purchased`, `received`, `deposited`, `refunded`, `transferred`, `authorised`) sits in its amount's sentence with no code word between them, with no strong asking word anywhere and no weak one in their own sentence.
  - **The loose-code check:** a code is 4 to 8 digits in any script, read as ASCII after NFKC (each digit by its distance from its block's zero), in one word or in groups a space apart in one clause. Never a code: a card, account or phone number glued to its mask or label (`XXXX0001`, `XXXX-XXXX-XXXX-1234`, `+100****0000`, `A/C:XXXX0001`); a date by its day and month, in one word or in three groups, with a month named in any script; a time in range (`10:15`, `14.30.45`); a number with its own marks (`1,250`); a year after its month.
  - **Labelled numbers** (engineering call; owner may override): the one number right after a label, in its clause, is the person's own (card, ending, ending with, A/C, AC, ACC, ACCT, account, ref, reference, or a mask such as `****`) or a labelled identifier (no, number, txn, trx, tran, trace, RRN, ID), and no code standing alone. A label that ended its clause (a full stop, a comma, a line break) names nothing, unless it is an abbreviation (`No.`, `Ref.`, `Acct.`, `A/C.`). A second number after a label is judged on its own, except three or more equal groups after an account's label (its number: `A/C 1234 5678 9012`) and a 24-hour time in range after a card's number (`card ending 4321 1430`). Glued and dotted references (`Ref:000111`, `Ref.No. 000111`, `FT1234ABC`) read as codes (engineering call; owner may override): they drop, counted, under a footer; with no footer a dotted one's number is bare and drops only when no past-tense money word sits beside the amount, and a glued one is kept unless words ask for it (`Ref FT26318ABC12` in an ordinary credit is kept).
  - Learning applies the same filter before any request exists, and only to a sender the person added.
- **Free-text slots stay cheap.** At most three per wording, never pressed together, each reading at most 120 characters (the most an answer may mark), so a hostile 1000-character message costs milliseconds.
- **SMS learning is its own AI call kind** (`sms_format`), on one learning rate shared with statements.
- **The phone is unchanged, so no bank without a plug-in reaches Nett yet.** The Shortcut and the iPhone app's Save to Nett both stop any text that does not match a plug-in bank's alert pattern ("Not a bank alert"), before it is sent. After this decision, binding, reading on the server, learning and questions work for any bank; texts from a bank without a plug-in arrive only once an iPhone release sends a bound sender's texts past the phone's alert-pattern gate (never past its code check). That release is the iPhone owner's, and "SMS from any bank" needs it.
- **Known limit (a follow-up):** card or account is decided by the kind a wording reads as, never by the word "card" beside the digits, so a refund to a card reads the card as an account suffix and finds no likely account, and, the mirror, an ATM withdrawal "from A/C XXXX0001" reads the account as a card's last four.
- **Draft for the owner, not decided: a learned wording decides a footed text, held masked until then.** The regex check that reads past a do-not-share footer keeps a code-shaped number in the one footed shape `isOtp` forgives, on every route (`LKR 5,000.00 debited from A/C XXXX0001 Ref 000000 Never share your OTP.`), and the same characters are alert data elsewhere (a date in groups, a glued reference, a time after a card's number), so no pattern over the text separates them. [Learned formats §11](learned-formats.md) weighs three ways: (a) keep the regex check and close the gaps, (b) read past no footer, (c) use a footed text only through a learned wording that types every number in it. It recommends (c), in steps:
  - **First, server only:** a bound sender's text that `isOtp` drops is dropped. A footed text it keeps is held: its amount, direction and stamp read from its opening (a known currency and an amount with two decimals), its text stored with every digit masked but that figure, its fingerprint, both retry checks and the text lock over the masked text, two held texts of one shape told apart by their stamp, and an `sms_unsure` question asked with that amount and day (installed iPhones show it). A footed text whose opening doesn't read is stored masked, unread and counted. The security words run on every route. A code is never stored, and the phone doesn't change. Cost: such an alert, which main books, is asked instead.
  - **Later:** wordings that type every number (a `reference` slot at its learned shape, no `#` wildcard), checked on their first real reading; then an iPhone release that sends a masked copy of a footed text, and the full text once a fetched wording reads it. That step needs a route-aware check at the endpoint, a change to the floor.
  - **Under every way:** the code shapes with no footer that D-132's rules still store, Sinhala and Tamil one-time-password words in `isOtp` (a Shortcut and an app release), and the real alerts with no footer that drop (§11.5). The iPhone release that sends bound senders' texts (§8.2 step 6) waits for the choice and for these. Sampath's own alerts are fixed on their own (D-139).

## D-133 A bank SMS can carry the phone's delivery id, and only the same id with the same text is a retry

**Anik, delegated engineering; owner may override (9 Dec 2026).**

**The problem.** Ingest treated the same sender's exact text within ±15 minutes as one message, because a Shortcut retry shifts `received_at`. Bank texts print their own minute, so that was safe for retries, but it threw away real money: two identical purchases in one minute (two coffees, a retried tap) are word for word the same, and so are two "transaction cancelled" alerts for the same merchant. The second was answered `duplicate` and never counted, and a second cancellation never voided its purchase.

**The rule.** The ingest body takes an optional `delivery_id` beside `received_at`: one UUID string, at most 64 characters, in either case, not the nil UUID; anything else is `400`.

- **With an id**, a message with the same `(owner, delivery_id)`, the same sender and the same text received within ±31 days is a retry: `200 {"status":"duplicate"}`, exactly like today's duplicate. Different ids are different messages even with identical text, so both purchases count and both cancellations apply. The fingerprint takes the id too, so two identical texts in one second do not collide on it.
- **A reused id.** The same id with another text is a client bug: the app gave one invocation's id to another message (a cached UUID, say). That message is stored as its own, never dropped, and its `ingest.sms` audit row carries `deliveryIdReused: true` (never the id, never the text). The flag lives in the audit log only: Activity shows an entry's action and outcome, not its details, so it is a diagnostic for whoever reads the log, not something the person sees. A reuse that arrives while the first message is still being stored is not flagged: the two texts take different locks and neither sees the other's uncommitted row. Both are still stored. Refusing the nil UUID guards the same failure from the other side.
- **Without an id** (the Shortcut, older app builds), nothing changes: the same text within ±15 minutes is one message.
- **Both at once.** A text with an id is also a duplicate of the same text within ±15 minutes stored without one, and a text without one of the same text with one. While a person has both the Shortcut's automation and the app's, each alert arrives twice, once from each; it must count once, whichever lands first.

**Storage.** `originals.delivery_id` (`uuid`, SMS only, indexed with the owner where present), read under RLS like the rest of the row. Insert-only: the app role may update only `status` and `parse`. No text beyond what was stored before. A reset replays each kept SMS with its id, so identical alerts stay apart there too.

**Locks.** None new. A retry carries its message's sender and text, so the (sender, text) lock ingest already takes serializes it with the original, and it then sees the original's row and its id, however long after the first it comes. A reused id with another text is another message and needs no lock. D-070's table is unchanged.

**The iPhone contract.** The app makes one UUID per "Save to Nett" intent invocation and sends it as `delivery_id` with that message; when it retries that same invocation it sends the same id and the same text, byte for byte. A retry whose text differs in any byte (whitespace, Unicode normalisation) is not a retry: it is stored again and flagged as a reused id. It never reuses an id for another message. If it does, Nett still stores that message and flags the reuse in the audit log (above); it is never dropped. The signed Shortcut is not re-signed and sends no id.

**Known limits.** A double-fired iOS automation is two invocations, so two ids and two messages: the window that used to swallow it no longer applies to messages with ids. Likewise two devices running the app's automation (an iPhone and an iPad that receives the same texts through forwarding) send each alert once each, with two ids, and every alert is counted twice. The app's setup should say to use one device; whether to go further is an open question for the owner. Two real identical purchases and one alert delivered twice look the same to Nett; it now counts both, because a missing purchase is worse than a duplicate a statement corrects (the never-posted question asks about it).

**Alternatives considered:**

- **Shorten the text window.** Two identical purchases a minute apart still collide, and a slow retry escapes.
- **A unique `(owner, delivery_id)` constraint.** Simpler, but it claims an id forever. A retry comes within minutes (`received_at` must be within 7 days anyway); 31 days, the longest feed capture window, bounds it without a permanent claim, and the (sender, text) lock gives the serialization a retry needs. It would also make a reused id drop its second message.
- **Derive an id on the server.** The server cannot tell a retry from a second identical alert; only the phone knows which invocation it is retrying.

## D-134 Bank feed holds after #116: a voided duplicate's message moves, a message held again shows, and receipts and settle-ups get past a likely duplicate

**Anik, delegated engineering; owner may override (9 Dec 2026).** Follow-ups to D-128.

**A message held again counts its 31 days from then.** The queue lists held messages of the last 31 days. It counted from when the SMS arrived, so a message given back long after (its payment voided, a first statement replacing the starting balance it settled into 40 days later) went back to held where nobody could see it. Every hold now writes when it happened into the message's `parse` (`heldAt`, from the request's clock), and the queue counts from that, most recently held first, then most recently received; a message held before this change counts from when it arrived, as before. Held times are compared as ISO text in UTC (`heldAt` is written with `toISOString`, and `received_at` is formatted the same), never cast, so a malformed value cannot break the queue. Only the owner can write a malformed one (the app role may update `parse`); it then sorts first and never ages out of their own queue, drops out of it at once, or (a value that still compares like a time, such as a bare date) sorts among the rest and ages out about on time, depending on how it compares as text; cosmetic and accepted. The read now narrows on a partial index of the unrouted SMS, since `received_at` no longer bounds it.

**A message settled into a payment voided as a duplicate follows the payment kept.** A never-posted question can offer "It's the … row": the person says the entry duplicates a statement's payment, and the answer voids it and links it `duplicate_of` the kept one. The message is evidence of that one movement, so it moves to the kept payment when that payment passes the test a new payment must pass to take a held message (`settlesInto`): exactly one payment fits the SMS join's exact test (amount, day, the merchant when it names one) among the join's candidates and the kept payment, it is the kept one, and it has no SMS of its own. Otherwise, as before, the message is held again. The move is audited (`message.moved`, from and to). Today's importer only offers that question when the row's amount differs from the entry's, so in practice the message is held again; the move is there for the case where it fits.

Locks: the answer takes the posting lock of each account those messages are on, in id order, before its transaction's lock (D-070's Answer row), as SMS ingest does before its candidates, so a concurrent SMS, feed apply or manual add cannot give the kept payment a second message.

Latent edges, unreachable today, closed anyway:

- **Another feed posting is exactly the message too.** The move reads the join's candidates again, so the message is held again rather than moved, as `settlesInto` decides for a new payment.
- **The kept payment voided meanwhile.** The move locks the kept payment (`for no key update`, as the SMS join locks its posting) and reads it again under the lock, so a void that commits first leaves nothing to move to: the message is held again, never settled into a void payment.
- **An account the answer did not lock.** The accounts are read before the locks are taken. A message moves only while this transaction holds its account's posting lock, checked with a lock attempt that never waits (it runs after the payment's lock, where waiting could deadlock). When another request holds that lock, the message is held again. The kept payment is locked only after the first account lock is held, never before: an SMS, import or receipt on that account holds its posting lock and then locks the payments it may join, the kept one among them, so waiting for the kept payment without the posting lock could close a cycle with it.

**Receipts and settle-ups get past a likely duplicate too.** A receipt that creates a payment on a bank or card account, and a settle-up on one, go through the same bank feed check as a manual add and can be refused as `bank_feed_duplicate`, but neither took `confirmNotDuplicate`, so a person recording a genuine receipt or repayment was stuck on every client. Both now take it, exactly as adds, answers and `savings_decision` do: optional and additive on the wire (`POST /v1/receipts`, `POST /v1/people/settle`, MCP `attach_receipt` and `settle_person`, the web's actions), sent only after the person has seen the refusal, skipping only the refusal (the posting locks are still taken), and changing nothing when there is no likely duplicate. The web offers Settle anyway on Settle up's refusal, the same toast as Add anyway, and focus follows the sheet as after any settle-up: nothing leaves the page. The web never creates a payment from a receipt (it attaches the photo to the entry just added, which Add anyway already covers), so it has no Record anyway. A settle-up or receipt still never settles a held message.

## D-135 PDF statements: the text layer read like a spreadsheet

Designed and built on 10 December 2026, behind the same off switch as learning; the design is [learned formats](learned-formats.md) §2.2, §4, §6, §7 and §8.3 to §8.4. The final disclosure text and how a locked PDF opens are the owner's (questions 2 and 7 there). Photos and scanned PDFs are not in this decision.

**Anik, delegated engineering; owner may override (10 Dec 2026).**

- **Off is today.** A PDF is opened only when the person has a saved PDF layout or learning is on; with the switch off `submitStatement` is today's `importStatement`, proven in both runtimes.

**Engineering call; owner may override.**

- **A text PDF takes a spreadsheet's path.** Its text layer becomes one sheet; the same masked request (`statementSample`, `maskValues`, the name scrub), the same saved layouts read by code with no model, and every check of the design run on it. It sends no more than a CSV does, so the unapproved draft disclosure covers it once one phrase names a PDF's pages; the build adds that phrase.
- **The iPhone gets the same, in the same change**, following the standing rule that the web and the iPhone app have the same features. One use-case (`formats.submitStatement`) answers the web and the app API (`POST /v1/imports?capability=statement-files-v1`), so they can't drift, and learning reaches the app with it, CSV and XLSX layouts included. Installed builds see no change.
- **A scanned PDF is refused with words** in this change and sends nothing. Reading pictures is a separate promise for the owner.
- **MCP reads PDFs with saved layouts only**: it never learns, and it refuses a locked PDF instead of taking a password.
- **`unpdf` 2.2.3, pinned exactly, in a function of its own.** MIT, no dependencies, a serverless build of PDF.js (Apache-2.0) with no `node:*`, worker or canvas. `pdf.ts` runs its own page loop on one document opened with explicit options, the same in both runtimes (`stopAtErrors: true` among them), cleaning up after each page and destroying the document at the end; `unpdf`'s helpers would open the file with their own defaults. `pdfjs-dist` is never installed (`unpdf` would switch to it in Node), and a golden test compares the sheets under vitest and `deno test`. Every PDF is hostile: size, page count, every picture's declared size (over 16 megapixels refuses the file before PDF.js could silently drop the picture) and all the pictures' pixels together (over 40 million) before any page is read. An Edge Function's CPU is 2 s per worker, shared by the requests it serves, so PDFs are read from the start in their own function, which the web, the app API and MCP hand files to; pages are inspected one at a time and reading stops at the first scan page.
- **Columns come from the table's own heading, chosen across all pages.** Lines from baselines, cells from gaps. The table heading is the heading block (two-line and group headings included) with the longest run of lines with a number under it, at its first appearance, so a cover page doesn't decide it, and the sample anchors on it. Numbers go to the band their right edge falls in and other text by its middle, so a blank money-out cell keeps the money-in amount in its column; a number whose right edge is within 2 points of a band's edge, or text a quarter across one, holds its line. Page furniture is a line whose text is identical, unmasked, on two or more pages at about the same height, ignoring the page's number where it stands alone ("2", "2/3", "Page 2 of 3"): an address block, a dated "Generated on" footer, "Page 2 of 3". A payment is almost never identical on two pages, and one that is breaks the running balance or the opening and closing when dropped, so the file is held; the heading block and its repeats, every line before the heading's first appearance, and a line with a decimal or grouped amount are never furniture. A repeated page-bottom line with amounts and no date is marked a page total instead, and every dropped line is reported. The cut is a judgement about layout, never about values: a wrong cut fails the running balance, the opening and closing or the totals.
- **What is read.** Horizontal text inside the page, including text drawn where no one sees it (white, clipped, under a picture), which is the bank's own and masked like the rest; the disclosure phrase says so. Hidden text is never read: over a picture it makes a scan page, anywhere else it refuses the file. A text PDF needs at least one real text page; a page that looks like a scan but shows some text is allowed only as the last page.
- **Page breaks pass only when they check, for every container.** A balance with no amount is skipped only when it equals the running balance there; so is an opening line after the first payment. A page total is skipped only when it starts with a learned total label or an end marker, or is a repeated page-bottom line the reader marked; has no date; prints no balance or the running one; and equals the sums of the rows since the table started or since the last page total, two or more rows, or one only when it prints the running balance. After anything skipped or dropped at the end of the table (a balance line, a page total, a summary line, furniture or a blank page), a derived closing is refused: only a printed closing can prove nothing was lost there.
- **A PDF layout carries its reader's version** (`pdf-1`), in the layout key too, so a reader change makes old layouts unknown again, never misread, and a saved layout opens a PDF with learning off only when its reader is the current one.
- **One heading, at one position**, for the sample and for apply, in every container: the first match within a window of 60 rows per sheet, or per page for a PDF, compared as `{ sheet, row }`. Learning reads from that position, never the model's, and refuses a layout whose heading is elsewhere, so a PDF is never learned from page 2's repeat of the heading, and a cover page can't push the heading out of reach.
- **Letter-spaced words** ("M R P E R E R A") are joined, and name words and month or day names are found at any offset inside them, for the name scrub and the month mask, in every container.
- **Only the PDF function carries PDF.js.** `readStatementTable` refuses a PDF as before; `readPdfStatementTable` (`read-pdf.ts`) opens one, and only `statement-files` imports it. The web hands PDFs to the function like the app API and MCP: parsed in the web server, a hostile PDF would block every request on that instance, and PDF.js patches built-ins for the whole process. `scripts/ci/pdf-reader.ts` fails CI when a web source or another function can reach it at runtime; the bundle script fails when `unpdf` reaches another function's bundle. Callers present a key derived (HMAC of a fixed label) from one of the project's secret keys, and the function accepts a key from any it holds (every injected secret key and the legacy service-role key, never one that looks public; Supabase refuses function secrets named `SUPABASE_*`), so no secret is added and none travels; the web's key must be one of them, which `scripts/statement-files-probe.ts` checks, and the app's and MCP's come from the service-role key, which must stay enabled; the password goes in the request body. A stopped worker (546) is tried once more, since another person's file may have stopped it; stopped twice, the file is unreadable. A function out of reach is "try again", nothing stored. Measured in Deno, the worst real statement (25 pages, a logo on each) takes about a tenth of the 2 s budget, so the page limit stays 25. A file built to exhaust a worker (a different 16-megapixel picture on each page) is refused first by a budget of 40 million declared pixels for the whole file. Every verdict of the byte scan is advisory, the no-size refusal included: what it can't see (inline pictures, pictures a crafted file puts inside an object stream, objects a file desynchronises it from on purpose) can stop only a worker that reads PDFs, whose other requests are PDF reads tried once more, and a picture lost that way is never read as rows. The scan's own memory stays constant: each dictionary keeps only the keys it judges.
- **The capability is a route of its own.** `POST /v1/imports?capability=statement-files-v1` is a separate route at the same method and path, picked only when the call names exactly that capability; every other call gets the route it always had, unchanged.
- **The web goes through the same entry.** The picker takes PDFs while learning is on or with a saved PDF layout (the page asks the server, and the server's own check of the file asks the same, so with PDFs off a `.pdf` posted to the action gets today's words and nothing is stored); its limit is 5 MB, under the action's 5 MiB body, so a file just under 5 MiB gets clear words. A locked PDF's password field is in no form, has `autocomplete="off"` and the password managers' ignore attributes, and is sent by the Server Action; the password goes with the file through the later steps of that upload, in memory only. An offer to learn comes only when no account was chosen, and one that can't be made never blocks the import, as before.

**Alternatives considered:**

- **`pdfjs-dist` directly.** The same engine, 37 MB, with its worker and legacy build to set up per runtime; `unpdf` is that work done.
- **`pdf-parse`, `pdf-lib`.** Old PDF.js and Node only; and no text extraction.
- **Sending the PDF to OpenAI.** It would send the whole file, unmasked, metadata included.
- **Exempting every label line from furniture.** A three-cell footer repeated on every page would then become a heading and cut the next page's rows into its columns.
- **Skipping any line whose amounts equal the rows above.** A last payment printed without its date would vanish, and a closing derived from the row before it would still add up.
- **Trusting `maxImageSize` alone.** PDF.js removes an over-size picture with only a warning, so a page would look blank and could be left out.
- **Keeping a locked PDF's password** so later files open by themselves. It is often the person's national ID number; Nett would hold one for every account.

## D-137 TypeScript stays pinned to an exact version: the sheet-test guard reads tests with its unstable API

The guard that every sheet test settles focus (`apps/web/src/lib/guards/sheet-test-focus.ts`) reads each test file's syntax tree from TypeScript's own parser, through `typescript/unstable/*` (in 7.x the parser runs in the native compiler, reached through its sync API). A text reader that blanked strings by hand was tried first and silently skipped files: a quote or a bracket inside a regular expression flipped its reading. Using the parser adds no dependency, but those entry points carry no stability promise, so `typescript` in the root package.json stays an exact version (no `^` or `~`). A TypeScript upgrade is its own change, with the guard's test run on it; if the API moved, that test fails loudly rather than skipping files.

**Engineering call; owner may override (10 Dec 2026).**

## D-139 Sampath's alerts are read whole or held, and a text a plug-in can't read is stored with its digits masked

Engineering call; owner may override (10 Dec 2026).

- **Why.** Sampath's parser read an alert up to its time and ignored the rest, and its merchant, location and transfer note took any text. A one-time code after the time, before the date, as the eCom reference, in the ATM location or as the transfer note was stored (`nett.originals.body` is written before parsing) and booked, for anyone capturing Sampath's alerts. The fix is the same under every way D-132's draft weighs: Sampath stays a plug-in route.
- **Read whole** (parser 1.1.0). `<currency> <amount> debited from AC <account> <detail> <DD/MM/YYYY> <time>`, then only `To Inq Call 0<9 digits>` and `Get protected -Do not Share OTP`. The figure is a known currency (or `Rs.`) and an amount with two decimals; the account is masked to its last four (`**0001`) or its 12 digits. The detail is typed: POS `<merchant> [<8-digit terminal id>]`, eCom `<merchant> [<8-digit reference>]`, ATM `<location>`, funds `<note>`, and no merchant, location or note holds a number a code could be: 4 to 8 digits in any script, alone or in groups joined by a space, a dash or a dot, counted in all or in one group (`482 913`, `48-29-13`, `482.913`, and since D-140 groups joined by `/`, `:`, `,`, `_` or `*` too; core `holdsCodeRun`, which reads digits in any script with the same helpers D-132's filter uses). Every documented sample, scenario text and demo text reads as before.
- **Held, never booked from a guess.** A text that opens like Sampath's alert (`<currency> <amount> debited from` or `credited to A/C <account>`) but does not read whole is held: from Sampath's sender, or from no sender or a contact's name when Sampath is the one bank of the person's whose alert it opens like (stored under Sampath's id, as an alert it reads would be). Its amount, account, direction and stamp are read before anything is masked. A held text's stamp is read as Sri Lanka's time, where Sampath stamps its alerts, whatever the person's own time zone (an alert either bank's parser reads whole is stamped the same way, D-140). The stamp is the last date and time standing on their own (`DD/MM/YYYY` or `DD/MM/YY`) within the alert's own text, since Sampath prints it after the alert: a date in a merchant's name, or one that is no date, never wins over it. Only the alert's own text counts: it ends at its inquiry line or its footer, or where a Sampath or ComBank alert pasted after it begins (a ComBank alert wherever it starts; the inquiry line, the footer or a Sampath alert even when glued to a digit before it, but not to a letter, and the inquiry line or footer not when a letter follows its words), so a date past those is never its stamp. A pasted alert of a bank Nett has no plug-in for does not end it. A stamp more than 10 minutes after the moment the text arrived (the 10 minutes two clocks may disagree, the endpoint's own allowance, `MAX_CLOCK_SKEW_MS`) is no day to ask with, and the question takes the day the text arrived. A stamp may stand up to 10 minutes after `received_at`, which may itself run up to 10 minutes ahead of the server: about 20 minutes ahead of the server's clock at most. When that crosses the owner's midnight, the question asks for the owner's next day, and its one-tap answer is refused until the server's clock passes that midnight: rare, and a later tap works. An old stamp stands, however old (engineering call; owner may override): the Shortcut sends the moment it runs and takes pasted text, so an old alert shared again is asked for the day it was stamped, as the same alert read whole would book it, and old alerts shared one after another keep their stamps apart. It is asked as the `sms_unsure` question of learned formats §5 ("Nett couldn't read all of it"), which installed iPhones show, and the answer posts that amount and day through the existing hold (`learned_unsure`, `held.reason` `read`, detail `alert_not_exact`). A plug-in gives its opening through `BankParser.readSmsOpening` (optional; Sampath's here, ComBank's with D-140).
- **Two banks, no guess.** A text from no sender or a contact's name that two of the person's banks read the opening of is stored masked, unread and counted by Capture health, under no sender and never asked: the question names the sender a text came from, and naming either bank would be the guess D-048 forbids. It still can't happen with today's plug-ins: both read an opening (ComBank's since D-140), but each opening is anchored at the start of the text on different first words (Sampath's on a figure, ComBank's on `Purchase`, `Withdrawal` or `Credit`), so no text opens like both.
- **Masked.** Any text a bank's own plug-in cannot read is stored with every digit masked (`maskValues`, any script); a held one keeps its opening's figure (`LKR 500.00`), which is money and is the question's own amount. The stored fingerprint, the retry check (`sameTextNearby` and the delivery id's) and the text lock use the masked text, so no hash of a code is kept. Two held alerts of one masked shape and one amount are told apart by the moment their openings stamp, as printed: the retry check compares it (`parse.stampedAt`), even a stamp more than 10 minutes after the arrival that the question doesn't ask with, so a phone whose clock is slow sends a retry that is still the one message. `14:14:01` and `14:20:33` are two messages, while the same text sent again is one. What it still can't tell apart, within the retry window (15 minutes): a second text that differs from the first only in masked digits (for a held alert, any digit but its amount) when the later text prints no stamp that reads (the retry check then matches the earlier one of the same masked text, stamped or not); and two held alerts with the same amount and the same stamp to the minute (`DD/MM/YY HH:MM` prints no seconds). The second is taken for a retry, neither stored nor asked, so the count can be one short. Delivery ids keep two texts apart only when both came with one: with the Shortcut on as well, an id-less copy of the first still takes the second within the window (D-133, both at once). Capture health's shape is read before masking. `parse.masked` (`digits`) and `parse.stampedAt` stay through every later status, an answer included. A bound sender's text is stored as it came: its learning needs it, and D-132's draft decides it.
- **No contract change.** The endpoint answers `accepted` ("Saved to Nett") for a held or unread text; the audit outcome is the existing `unrouted` or `ignored`. NettKit decodes the status only.
- **Costs.** A real Sampath alert in a shape no sample shows is asked, not booked, until the parser reads it: a merchant, note or location holding a date, a time or a number with marks (`26/11`, `12:30`, `14:14:01`, `1,234`, `12,500`, `NO_12_34`, `A*12*34`), a 4-digit terminal id, a merchant name or ATM location with a store number of 4 to 8 digits (`TOG4329…`, `M 07512…`: 9 of the iPhone corpus's generated alerts), a transfer note with a destination's last four (`CEFT TO 5678`), a new line after the time. A lakh-grouped amount has no opening, so its text is stored masked, unread and counted. A masked text's digits can't be read back later.
- **Older rows.** Messages stored before parser 1.1.0 keep their text as it came, a code in one included. Masking them once is a separate step, reviewed before it runs on production data; this change touches no stored row.
- **Not closed.**
  - A code printed in a typed place at that place's exact shape (8 digits as the terminal id) is read: the trust every plug-in parser has. Letters and digits with no run of 4 or more (`A1B2C3`) stay part of a name.
  - ComBank's parser had the same hole (its patterns were not anchored at the end and its merchant took digits); D-140 closes it the same way.

## D-140 ComBank's alerts are read whole or held too, and both banks' alerts are stamped in Sri Lanka time

Engineering call; owner may override (10 Dec 2026).

- **Why.** D-139 left ComBank open: its patterns were not anchored at the end and its merchant took digits, so `Purchase at SAMPLE CAFE 482913 for LKR 850.00 …` was read with merchant `SAMPLE CAFE 482913`, and the text stored as it came. And an alert either parser read whole took its stamp in the person's own zone, though the bank stamps it in Sri Lanka: a New York profile booked a Sampath alert stamped 27/11 01:05 at `2026-11-27T01:05-05:00`.
- **ComBank reads whole** (parser 1.1.0). Every pattern is anchored at the end, and only ComBank's own trailing text may follow: a full stop, a decline's "Please check your balance and try again.", an ATM's digital-receipt line with its 16-character link. No merchant, ATM location, decline reason or credit channel holds a number a code could be (`holdsCodeRun`, as D-139, its groups now joined by any of a space, `-`, `.`, `/`, `:`, `,`, `_` or `*`), a phone number glued to its mask set aside only in its exact shape: a plus, a country code of 1 to 3 digits, two stars or more and the last four digits, standing alone (`+100****0000`, as a foreign merchant prints it). A credit names its account by its 10 to 12 digits or masked to its last four. Every documented sample, scenario text and demo text reads as before.
- **Held like Sampath's.** A text that opens like a ComBank purchase, withdrawal (money out) or credit (money in) but does not read whole is held exactly as D-139 holds Sampath's: read on the real text (amount; the card it names, or for a credit an account of ComBank's shape, else none; and its stamp: the first date and time after its figure, where ComBank prints it, or for a credit its time after the account, dated as a read credit is), stored with every digit masked but its figure (`LKR 850.00`, where it sits mid-text), and asked as the `sms_unsure` question (`BankParser.readSmsOpening`). Its own text ends where another ComBank or Sampath alert begins.
- **An unread cancel that names its card is asked.** A cancel voids a booked purchase, or asks `cancel_ambiguous`. One that starts as a ComBank cancel but whose merchant does not read names its card (`BankParser.readUnreadCancel`), and the card is kept in its record (`parse.cancelCard`) so it is asked again when its card is routed later: its text is stored masked, its merchant is never trusted (no purchase is voided by it), and `cancel_ambiguous` asks which purchase on that card was cancelled ("A purchase on <card> was cancelled. Which one?"), a question installed iPhones already show. A decline moves no money, so one that does not read whole is stored masked, unread and counted, and so is, from ComBank's own sender, a text that does not start as a cancel (`hey YOUR TRANSACTION AT …`, which names a card but is no cancel of the bank's); from a contact's name such a text matches no alert signature and is not stored. After a void the event names no merchant, so it reads "Cancelled at the merchant".
- **From no sender or a contact's name,** a text a plug-in bank's parser cannot read is still that bank's when it opens like its alert, or, when no bank's alert opens it, when it starts as one of its alerts by their signatures (a decline or a cancel has no opening; never one quoted after other words, `fwd: …`): held, asked or counted under its id. This holds for every plug-in bank: a Sampath alert whose amount has no opening (lakh-grouped) from a contact's name is now stored masked and counted under Sampath's id, where it was dropped. Openings come first, so a held alert with another bank's alert pasted after it stays the first bank's, and D-139's two-bank rule stands.
- **Stamped in Sri Lanka time.** An alert either parser reads whole takes its date and time as Sri Lanka's (`SRI_LANKA_TIME_ZONE`), and ComBank dates a credit by when it arrived there; the person's own zone moves none of them. For a person in Sri Lanka nothing moves. Elsewhere the transaction's day can: for a profile in New York, an alert stamped before 10:30 Sri Lanka time (09:30 while New York keeps summer time) now lands on the previous New York day, its true one; only a credit's day depends on when it arrived (the old reading dated some a day early by the profile's clock, a real fix); the shifts are 10.5 hours earlier (9.5 in New York's summer time) for every stamped alert and some credits, and 13.5 or 14.5 hours later for some credits only. Statement matching's window (a day before to six after) still covers New York, at its edge.
- **A time inside a DST gap** is the time after it, as `localToIso` always said: 02:30 on New York's spring-forward day is 03:30 EDT, no longer 01:30 EST.
- **Each bank's alert signatures have a module of their own**, so each parser tells where the other bank's pasted alert begins without importing it.
- **Costs.** As D-139's: a real ComBank alert whose merchant or location prints a store number of 4 to 8 digits is asked, not booked (the iPhone corpus's `generated[17]`, `[23]` and `[24]`, three descriptors with a 4-to-8-digit run, each as a purchase and an ATM withdrawal and a credit, now held, a decline, now counted, and a cancel, now asked with `cancel_ambiguous`; the documented samples, scenarios and demo read as before), until the parser reads it.
- **Deploy window.** As D-139 allowed: a retry that arrives after this release of a text stored raw before it is compared masked against the raw stored copy, so it is stored and asked again once.
- **Not closed.**
  - The ATM receipt link's token is read at its exact shape (16 letters or digits) and stored as it came: the trust a plug-in gives a typed place.
  - The masked phone number is set aside only in its exact shape above, anything wider is a code; that shape still lets four digits after a mask through (`+94**1234` reads).
  - A code split into groups of 3 digits or fewer among more groups, more than 8 digits in all, reads (`SAMPLE 10 20 482 913`): `holdsCodeRun` counts 4 to 8 digits in all, or in one group. Contrived, and so on main too.

## D-149 The iPhone tab bar is the system control, placed by its glass, and floats over the screens

The owner reported on 9 December 2026 that the bar was still squeezed, not aligned with Add, and sat on a black band. All three came from the build, not the design. A standalone `UITabBar` draws its glass inside its own frame, not on it (measured on an iPhone 14 Pro: 21 pt in from each side, with 21 pt of empty bar under it). Given the pill's slot as its frame, the glass came out 42 pt narrower than the slot and 11 pt above Add's centre. Giving the bar its own row under the screens (D-126's second paragraph) left the window showing through around it.

A pill drawn by the app fixed the geometry but lost the system's Liquid Glass bubble on touch and slide, which the owner asked for the same day. So the pill stays the system's control, and the app measures where the bar draws its glass and gives the bar the frame that puts the glass exactly on the slot (`MainTabBarLayout.systemBarFrame`). Add takes the glass's measured height. The bar floats over the tab view. Screens run to the bottom edge, scroll under the glass and add the bar's height to their bottom safe area, so the last row still scrolls clear. This supersedes D-126's second paragraph. Its first paragraph stands: nothing is drawn behind or around the bar.

Cost: the placement reads the bar's subview frames, which UIKit does not document. If a later iOS draws the glass elsewhere, the measurement follows it. If nothing can be measured, the bar takes the slot's frame as before: narrower glass, never a broken bar. Glass and touch exist only on a device, so the bar is checked there (`--nett-tab-preview`, ios/ARCHITECTURE.md).

## D-150 Nett launches on nettsavings.com as three apps

**Owner decision (10 Dec 2026).** The website is a new Next.js app, `apps/site`, on `nettsavings.com` (marketing, the blog in MDX, MCP docs, legal pages, support, download; no sign-in; `www` redirects to the apex). The web app moves to `app.nettsavings.com`, with the admin panel at `/admin`, role-checked on the server. MCP moves to `mcp.nettsavings.com` as `apps/mcp`, built with xmcp. The API stays in the Supabase Edge Functions; installed builds and the Shortcut keep working because they talk to Supabase directly. Hosts, cookies and DNS: [domains.md](domains.md).

Engineering calls inside it:

- **Cookies stay host-only.** No auth cookie sets `Domain`, so a session on the app host is never sent to the website or the MCP host, which hold nothing that needs it.
- **The old host redirects every path except `/.well-known/`.** Next.js applies redirects before `/public`, and an AASA behind a redirect fails Apple's check, which iOS caches at install. The old file keeps naming the old bundle until that build is deleted from the phone.

## D-151 The iPhone app becomes com.nettsavings.app, and passkeys move to app.nettsavings.com

**Owner decision (10 Dec 2026).** Bundle id `com.nettsavings.app`, extensions `.widgets` and `.share`, app group and keychain group on the same prefix, Apple team `FMS4W53T57`; the same id becomes the Android package later. The passkey relying party becomes `app.nettsavings.com`. This is the re-enrolment plan D-020 asked for before any domain change, and it supersedes D-020's host and the "relying party for good" line in `docs/ios/ARCHITECTURE.md`. With no active users, re-enrolment costs nothing, so the old relying party is dropped, the `nettledger.com` preparation already on main (the iPhone app's hosts and entitlements, their tests and docs) is removed, and the Related Origin Requests idea, which never landed, is not pursued.

Cost: passkeys made for `nett-ledger.vercel.app` stop working, and the new bundle is a separate app on the phone, so the old build stays installed until the new one is signed in and checked.

## D-152 The server reads RevenueCat for the truth, and the webhook only says when

A RevenueCat webhook can arrive late, twice or out of order. Applying each event's fields would let an old `EXPIRATION` overwrite a newer `RENEWAL`. So the webhook only records the event id (once) and names the person; the server then reads that person's current customer from RevenueCat's API and replaces their `nett.entitlements` row from it. The same read serves the app's `refresh` after a purchase, so access never waits on a webhook. A failed read answers `503` and forgets the event, so RevenueCat's retry does the work again. Contract: [billing.md](billing.md).

Cost: one RevenueCat API call per event and per refresh, well inside the free tier's limits.

## D-153 Sandbox purchases unlock Nett

App Review buys with sandbox accounts against the production server, and TestFlight builds can only buy in the sandbox. Refusing sandbox entitlements would fail review and make TestFlight unusable for checking the paywall. The row keeps its environment, so revenue numbers can leave sandbox out.

Cost: a TestFlight tester can unlock Nett without paying. Testers are invited by the owner.

## D-154 The webhook is its own Edge Function, `billing`

The `app` function authenticates people; the webhook authenticates RevenueCat with a shared secret and has no person. Keeping them apart keeps each function's one auth rule simple and lets the webhook be deployed, limited and logged on its own. It is the same project, packages and release, not a new backend.

## D-155 Deleting an account removes the RevenueCat customer and warns about App Store billing

Deleting a Nett account cannot cancel an App Store subscription: only the person can, in their Apple account. While the subscription is live, the deletion sheet says so and offers Manage subscription first. The deletion queues the RevenueCat customer's removal: a `revenuecat_customer` follow-up holding the id, and nothing else, goes into `nett.deletion_followups` on the system path before the auth user is deleted, because the person's rows are gone after it. The hourly jobs (D-180) delete the customer from RevenueCat and retry until it succeeds, so nothing keyed to that id is left there, and every RevenueCat call stays inside the Supabase functions, the only place the secret key lives. The storage sweep (D-119) stays about files.

## D-156 apps/mcp wraps packages/mcp, and is proved against the old function before anyone uses it

**Owner decision (10 Dec 2026)** to build the new host with xmcp, keeping logic, input rules and audit logging in `packages/mcp`. Each tool file only names its tool; `nettTool(name)` takes everything else from `packages/mcp`. The HTTP tests become one suite that runs against both hosts. Contract: [mcp-server.md](mcp-server.md).

Engineering calls inside it:

- **Raw arguments reach `callTool`.** Today every call but `preview_bank_feed`'s (unaudited by design, ARCHITECTURE.md §9) writes an audit row, invalid input included. If xmcp validates input before the tool runs, an invalid call would leave no trace, so the new host intercepts `tools/call` before that validation. Nothing of `createNettMcpHandler` is copied; if xmcp cannot reach raw calls, the xmcp app mounts `createNettMcpHandler` itself as its route.
- **The request ceiling follows Vercel's plan.** Hobby accepts 4.5 MB per request (files up to about 3.3 MB, a clear `413` above); Pro with `VERCEL_SUPPORT_LARGE_REQUEST_BODY` restores today's 8 MiB. With no MCP users before the subscription goes on sale, and Pro arriving that day (D-177), the gap costs nobody anything; chunked uploads would be machinery for no one.
- **Metadata at three paths:** the RFC 9728 path for a resource with a path (`/.well-known/oauth-protected-resource/mcp`), the root, and the suffix form `packages/mcp` names in its `401` today, so the challenge does not change.
- **`mcp.nettsavings.com` is the address, decided.** Parity is a gate the build must pass before it goes live, not a choice made later. Once live, it is the only address Nett shows, and the Supabase function is retired in the next release, with no redirect: MCP clients do not reliably follow one on POST, and there are no active users to move.

## D-157 Vercel builds each app only for its own changes, and production waits for the gate

The website deploys from `main` when its files or its packages change. The MCP project builds from `main` the same way, but production domains are not assigned automatically: a deployment is promoted after the release gate, as the web app's are. A Node script (`scripts/vercel/should-build.ts`, run as each project's Ignored Build Step; Vercel skips on exit 0 and builds on exit 1) decides from the workspace graph which apps a push touched, so a `docs/` or DECISIONS change builds nothing. It runs with Node because it runs before install, when only Node is certain to be there. Vercel's own "skip unaffected projects" counts any change outside a workspace as global, which in this repo is almost every pull request.

## D-158 Three kinds of mail on three addresses

**Owner decision (10 Dec 2026):** Resend on the owner's account; sign-in mail through Supabase Auth's custom SMTP from `mail.nettsavings.com`; news through Resend Broadcasts from `news.nettsavings.com` (who gets it: D-176); `support@` and `hello@` forwarded by Cloudflare Email Routing.

Engineering calls inside it: separate subdomains and keys, so news can never hurt sign-in delivery's reputation, the sign-in key (restricted to `mail.`) can never send news, and the full-access key never leaves the news function; a daily news cap inside Resend's shared daily budget, so news never uses up sign-in mail's share; the footer's double opt-in is built on a confirmation POST, because Resend has none and a scanner must not confirm anyone. Details: [email.md](email.md#senders-on-nettsavingscom-d-158).

## D-163 The subscription refusal is a denial that names itself

`billing.requireAccess` refuses with `permission_denied` carrying `refusal: 'subscription_required'`, not a new error code. Every surface that knows billing says `subscription_required` on the wire: MCP answers `Error (subscription_required): …` with a structured error, the app API will answer `402` with its slice. A surface that does not know billing yet (the web's error copy, the app API's status table) still refuses, as a plain denial, instead of failing to build or answering 500, and the audit log records the refusal as `denied` through the rule every other denial uses. The same pattern carries a likely bank feed duplicate (D-128). Contract: [billing.md](billing.md) §4.

Cost: an adapter must ask `billing.isSubscriptionRequired(error)` before its generic denial, or it shows "Not allowed" where "Subscribe" belongs. Each surface's slice adds that check with its copy.

## D-164 What RevenueCat's v2 answer means for the row

The server reads two v2 resources per person: the customer (its active entitlements) and its subscriptions. A subscription names the `nett` entitlement by lookup key, which maps RevenueCat's internal entitlement id without a third call or a configured id. Whether the entitlement is active, and until when, comes from the customer's active entitlement, because that expiry includes the grace period while a subscription's period end does not; the rest (period, store, environment, product, renewal, billing issue) comes from the subscription carrying `nett` that gives access, else the one that ended last. v2's `product_id` is RevenueCat's own id; the row keeps the store's product id, which v2 nests on that product under the subscription's entitlements, or nothing when the answer does not carry it. Values RevenueCat adds later never fail a read: an unknown store is `other`, an unknown environment counts as `sandbox` (never revenue), an unknown renewal status as not renewing (the app never promises a renewal Nett cannot vouch for). The v2 subscription has no timestamp for a billing issue, so `billing_issue_at` is when Nett first saw it, kept while it lasts. Reads happen outside any lock, so a slow one could land after a newer one: each read is stamped with the time just before its RevenueCat call, and the writer drops a read older than the stored row's (two first writes at once included), so the latest read always wins. A 404 counts as "no customer" only when RevenueCat's error body says `resource_missing` for the customer; any other 404 is retried, because lapsing a paying person or finishing a deletion on an ambiguous answer cannot be undone by the next read.

Cost: two RevenueCat calls per read instead of one; an introductory or prepaid period reads as `normal` until RevenueCat's v2 says which it is. These readings follow RevenueCat's reference and samples; real sandbox answers confirm them before enforcement is switched on ([billing.md](billing.md) §9).

## D-165 A deleted account's RevenueCat customer goes only once the account is gone

The deletion queues the `revenuecat_customer` follow-up after the files are removed and before the auth user is deleted; if it cannot queue it, the deletion stops there, with the account still there, so no customer is ever left without a way to remove it. The hourly job acts on a row only once `nett.auth_user_exists` says the user is gone: a deletion that stopped half way leaves a live person, and their customer must never be deleted. Such a row is skipped, not failed, and looked at again an hour later. A RevenueCat failure is retried after 1, 2, 4, 8 and 16 hours, then daily, never sooner than RevenueCat asks. A row that has not succeeded within 7 days of being queued is given up: kept with its last error and counted by the admin snapshot, for an operator to finish. Queued again (the person deletes again), any row starts over, its 7 days counted from that deletion; a job still holding the old row cannot give it up or defer it. A job that runs out of its own time mid-call counts nothing as failed.

Cost: a RevenueCat customer can outlive its Nett account by up to an hour, or by 7 days and an operator's step when RevenueCat keeps failing.

## D-166 Smaller billing calls: Start over keeps the subscription, and the jobs keep to a budget

- **Withdrawing is never paywalled.** The always-open calls (billing.md §4) include revoking agent tokens and connected apps, deleting AI memory, bound SMS senders and reading the activity log, beside the AI switch and consent (a profile update): a person without a subscription can still take back access, consent or data, and see what was done.
- **Start over keeps the entitlement.** A subscription is not workspace data; `nett.workspace_kept_tables()` lists it, so a reset never removes access someone paid for.
- **The refresh limit counts reads that reached RevenueCat.** Ten an hour per person, counted in the activity log; a refused refresh does not count, a failed one does. There is no lock around the count (the row is written after RevenueCat answers, outside any transaction), so two refreshes sent at the same instant can both pass it: the limit protects RevenueCat's budget, and a handful over does not hurt it.
- **The missed-renewal job skips rows read in the last 15 minutes**, which a webhook or the app's refresh just did.
- **Each hourly job gets at most 30 seconds of the run's one deadline** (110 s, so the run answers inside the 120 s pg_net waits for it, D-180). It stops taking work 3 s before its limit, records what it did and leaves the rest for the next hour; one still running at its limit is recorded as timed out and the run moves on. A job whose previous run is still going is left alone.
- **The admin panel counts states with the same rule as the server** (`nett.billing_state`, tested row by row against `accessFrom`), and keeps per-day counters (RevenueCat read errors, trials started and converted) because entitlement rows are replaced and keep no history.

## D-171 The App Store name is "Nett Savings"

**Owner decision (10 Dec 2026).** The store listing is "Nett Savings", matching the domain and the mail senders people see. The name under the icon, and the product everywhere in its own copy, stays "Nett". Earlier planning used "Nett Ledger"; it was never published.

## D-172 The paywall comes after the account is saved

**Owner decision (10 Dec 2026).** Onboarding runs seven steps: welcome, banks, payday and salary, monthly payments, the reveal, saving the account (Apple, Google or email), then a checklist filled from the banks picked. The 14-day free trial is offered right after the account is saved. Nothing before it needs a subscription, and "Explore the demo" never does.

## D-173 Without a subscription only Settings opens, and nothing that arrives is lost

**Owner decision (10 Dec 2026).** A person in `lapsed` or `none` sees the paywall in place of every screen except Settings (subscription, Restore, Manage, export, sign out, delete). Bank SMS keep being stored, so the ledger is complete when they come back. The server refuses the rest with `subscription_required` in one check (`billing.requireAccess`) that the app API, MCP and the web's actions and page data all go through, so an old build, an agent or a hand-made request cannot get around it. Saving the account in onboarding, devices and the Shortcut's setup stay open, because the account is saved before the paywall and capture must keep working. The AI pauses for a person without access, so a lapsed account costs nothing. Details: [billing.md](billing.md) §4.

## D-174 App Review uses the demo and Sign in with Apple

**Owner decision (10 Dec 2026).** The review notes point to "Explore the demo" for a populated synthetic workspace, and to Sign in with Apple for a fresh account that reaches the paywall and buys in the sandbox. No password sign-in is added for review.

## D-175 Sri Lanka only at launch

**Owner decision (10 Dec 2026).** Nett reads Sri Lankan banks only, so the App Store availability is Sri Lanka. It also keeps the listing out of the EU's trader-disclosure rules until there is a reason to sell there.

## D-176 News: the footer confirms by email, onboarding's save step is ticked, and only the address, bank codes and setup progress reach Resend

**Owner decision (10 Dec 2026)**; this settles who gets the news D-158 sets up. The website footer subscribes after a confirmation email. Onboarding's save step shows a box ticked by default ("Send me tips for my banks and Nett news"), with no confirmation email because sign-in just proved the address. Subscribers get a welcome email, then tips personalised by their onboarding picks, then product news.

Engineering calls inside it:

- **The default is one setting** (`NEWS_OPT_IN_DEFAULT`), so it can be turned off without a code change if legal review finds a ticked box is not consent under Sri Lanka's PDPA.
- **Nett's database is the consent record** (when, where, which wording, every unsubscribe); Resend holds the list and the sending. Unsubscribes made in Resend come back by webhook.
- **Minimal personalisation data:** the address, bank codes and setup progress only. Amounts, salary, payday, balances and ledger data never reach Resend.
- **A `news` Edge Function** holds the full-access key, the pending footer signups and the Resend webhook, so the website holds no key and no list, and a signup reaches Resend only after it is confirmed ([email.md](email.md#news-who-gets-it-and-where-each-step-runs-d-176)).

## D-177 Paid tiers start on the day the subscription goes on sale

**Owner decision (10 Dec 2026).** Everything stays on free plans until then. Vercel's Hobby plan is for non-commercial use only, so the account moves to Pro when the subscription goes on sale. Resend's free plan (100 emails a day, sign-in mail included) is the other likely step once welcome and tip emails grow.

## D-178 Google's consent screen may show the Supabase address

**Owner decision (10 Dec 2026).** Without Supabase's paid custom domain, Google shows the project's `supabase.co` host during Google sign-in. Accepted for launch; revisit after it.

## D-179 TestFlight builds come from one hand-started workflow behind an approval, and App Store Connect setup is code

The repository is public, so the App Store Connect key lives only in the `testflight` environment, and **the environment is the guard**: it deploys from `main` only (selected branch, not "protected branches"), asks the owner to approve each run before a job can read a secret, and lets no administrator bypass it. A run on another branch uses that branch's copy of the workflow, so the file cannot be the guard; a test keeps the file on `main` honest (started by hand, one job behind the environment, GitHub-hosted runners only, no expressions inside scripts). Signing is automatic through the key (cloud-managed certificates), so no certificate or profile is stored anywhere. Build numbers come from App Store Connect (one more than its highest) and runs never overlap; a run right after another can still pick a number Apple has not finished receiving, and Apple then refuses that upload loudly. The workflow refuses to sign anything but `com.nettsavings.app`.

Bundle ids, capabilities, the subscription group and product, its Sri Lanka-only availability and the internal TestFlight group are set by `scripts/appstore/setup.ts` from `config.ts`: a dry run by default, idempotent, and it reports what differs instead of overwriting it. The app record, the price, the free trial, the app's availability, age rating and App Privacy stay on App Store Connect's website, where the API has no endpoint or the choice is the owner's. Details: [appstore/README.md](appstore/README.md).

**The approval is the owner's, by rule as well as by setting.** The required reviewer is the owner's account, and the agents that build Nett act through that same account, so GitHub cannot tell an agent's approval from his. Self-approval must stay possible for a one-person team, so the rule is written instead: no agent ever approves a `testflight` deployment; the owner approves each run in GitHub himself.

Cost: the first run checks the two things that cannot be tested before the key exists (signing without a development certificate on the runner, and APNs production in the exported build).

## D-180 One hourly `jobs` function for the work that needs a vendor's key, and one queue for what deletion leaves behind

Billing, news and sign-in each have hourly work that calls a vendor with a secret key: re-reading missed renewals, syncing news contacts and sending welcome and tip emails, and removing what a deleted account left with RevenueCat, Resend and Apple. The web's hourly tick (`/api/cron/tick`) cannot do it without spreading those keys to the web app, and `nett.call_app` only reaches the web. So:

- **A `jobs` Edge Function** (`POST /functions/v1/jobs/hourly`) runs them. pg_cron calls it hourly through pg_net, with a `nett.call_function` beside `nett.call_app` and its own secret in the vault. The function is only a runner: each job's logic lives with its area (`billing`, `news`, sign-in), runs in its own try, and records a run for the admin panel's Jobs page. One job's failure never stops the next.
- **`nett.deletion_followups`** holds what an account deletion must still clean up elsewhere: `revenuecat_customer` (the user id), `resend_contact` (Resend's contact id; D-191 made the subject `<owner id>:<contact id>`, so the job can confirm the account is gone first, and a check constraint holds that shape), `apple_token` (Apple's refresh token, sealed). The deletion writes them on the system path before the auth user goes, with nothing else about the person; the jobs act on a follow-up only once the auth user is confirmed gone (a deletion that stopped half way must not clean up a live account), retry, and remove each row once done.
- **Every vendor secret stays in the Supabase functions**: RevenueCat, Resend's full-access key and the Sign in with Apple key. The web app and `apps/mcp` hold none.

Cost: one more function and one more pg_cron entry; vendor clean-up after a deletion can take up to an hour.

## D-181 What onboarding asks stays on the device until the account is saved

The person builds their picture before they have an account (D-172), so nothing they type has anywhere safe to go: the web keeps it in this origin's `localStorage` (never a URL, 30 days at most, cleared on save, sign-out, conflict and "Start again") and the iPhone app in its own container. The catalog and its logos ship with each app, so the first five steps make no network call that carries anything typed. The installed web app offers only the email code at the save step, because an OAuth redirect strands a Home Screen web app's session in Safari (D-046). Contract: [onboarding.md](onboarding.md).

## D-182 The reveal spreads the month's leftover over the whole cycle

**Proposed; owner to confirm** (it decides the number people see first). `estimateSafeToSpend` divides what is left of the salary after the monthly payments and savings by the whole cycle, from the last payday to the next, assuming even spending so far. Dividing by the days left instead would overstate it mid-month: on the 15th with ten days to payday it would show three times the honest figure. It lives in `@nett/core`; the iPhone app ports it to Swift and both run one shared vectors file.

## D-183 Saving the picture makes a typed pay cycle; whether Home shows it waits for the owner

Saving creates the places, the salary source, reserved items and a pay cycle marked `basis = typed` carrying `assumed_spent_minor` (the even share of the days before the save) and `counted_from` (the save day), so the data for either answer below exists from the first minute.

**Home: proposed, owner to confirm.** The owner's Safe to spend rule (D-129) shows nothing on Home until a payday has been seen, and the design docs keep that open as a question for him. Until he answers, Home follows D-129 as it is and ignores typed cycles; the estimate shows in the reveal and as the first line of the checklist. If he confirms Home showing the estimate, D-129 adds the typed cycle's assumption to `spent` and counts real spending only from `counted_from`, so Home shows exactly the reveal's figure on the save day and nothing before the save is counted twice (a card purchase that posts late, an entry dated earlier, an earlier Track from). That change is Safe to spend's, made by its owner after the answer, not by the onboarding build. Track from keeps D-057's default either way.

Engineering calls that stand either way:

- **Reserved items are the one source** of the plan's reserved amount (`nett.plan_reserved_items`); `plan_settings.reserved_minor` is derived from them and never written directly. An existing caller that writes the total sets the "Reserved" item to the total less the others. Linking an item to a recurring charge removes the item.
- **Savings are held back, not moved,** until the person picks where they go in Plan, and the switch to D-129's savings target happens when the next cycle opens, so the figure never jumps mid-cycle and no Confirm button appears that the plan cannot carry out.
- **A wallet's balance counts only once anchored,** as a bank's does; otherwise a picked wallet would read as a known zero and make the figure 0. A Safe to spend change, made by its owner before onboarding ships.
- **"Already set up"** is exact (a saved picture, any bank, card, wallet, investment or person place, a non-bootstrap income place, or a non-void transaction), checked under a lock on the profile row so two devices cannot both save.
- Day-of-month paydays only in version 1: "last working day" would need the bank and Poya holiday calendar Nett does not keep.

## D-184 Apple and Google sign in natively on the iPhone, always with a nonce

The iPhone app uses Apple's own sheet and Google's iOS SDK, not a browser, and exchanges their ID tokens with Supabase (`grant_type=id_token`) through NettKit's client. Every exchange carries a nonce (the hash to the provider, the raw value to Supabase), so Supabase's "skip nonce check" stays off: a leaked Google ID token cannot be replayed into a session. The web's callback gets its own outcomes for these providers (cancelled, refused) instead of the email link's. Contract: [sign-in-providers.md](sign-in-providers.md).

## D-185 The web's Apple client secret is renewed by a script the owner runs

Supabase needs a client-secret JWT for Apple on the web, valid at most six months. Automating its renewal would mean storing a Supabase management token somewhere that runs on its own, which could change every auth setting. Instead `scripts/auth/apple-client-secret.ts` mints a five-month secret, sets it with the owner's own token, and records its expiry in `nett.key_expiries`, which the admin panel reads to warn 30 and 7 days ahead. An expired secret breaks only Apple sign-in on the web.

## D-186 Apple refresh tokens are sealed with their client id, and revoked only once a deletion has finished

Apple's revocation (App Store 5.1.1(v)) needs a refresh token, and Supabase keeps none. Nett keeps each one with the client id it was issued to (the app's bundle id, or the web's Services ID, since revoking needs the matching id), sealed by ECIES on Web Crypto (ephemeral P-256, HKDF-SHA256, AES-256-GCM, owner and client id as associated data, a versioned envelope naming its key) so any writer needs only the public key and only the functions can open it. Deleting the account moves every kept token into `nett.deletion_followups`; the hourly jobs act on a follow-up only once the auth user is confirmed gone, so a deletion that stopped half way never revokes a live account, and that rule holds for every follow-up kind. A revoke ends on `200` or `invalid_grant` and gives up after 7 days with an admin alert.

## D-187 "Hide my email" is its own account at launch

**Proposed; owner to confirm.** An Apple relay address is a different address, and Supabase links accounts only on the same verified email, so a relay sign-in and a real-address sign-in are two accounts. Manual linking would add an account-merging flow before launch for a rare case; Settings shows which address an account uses instead.

## D-188 The news record: one subscriber per person, every consent kept, and a footer address only until Resend holds it

D-176 makes Nett's database the consent record. It keeps two tables: `nett.news_subscribers`, one row per subscriber (an account, or an address that subscribed in the website's footer and has no confirmed account) with its state now, Resend's contact id and what the sync still owes; and `nett.news_consents`, every subscribe and withdrawal, append-only: when, where, which wording, and Resend's reason. A person reads both through RLS; only security-definer functions write them. Contract: [email.md](email.md#news-who-gets-it-and-where-each-step-runs-d-176).

Engineering calls inside it:

- **One person is one record.** A footer confirmation for an address an account has confirmed is recorded on the account, and when an account confirms an address that subscribed in the footer, that subscription joins the account (a trigger on `auth.users`). Settings then shows the truth, and Resend holds one contact per address. The merge carries the welcome (sent by either row means sent), so a person is welcomed exactly once. Every path takes the owner's lock before the address's, the trigger included, and locks subscriber rows in id order; a footer confirmation reads the owner again under the address's lock, and if an account confirmed the address meanwhile it is refused as retryable (and retried once) rather than recorded on the wrong subscriber. The trigger never stops a sign-in for news: when it cannot take its locks it warns, and an address change still leaves the account's row unknown and due (needing only the row's lock); only if even that fails does the change fail, loudly, rather than commit with Resend's state wrongly known.
- **Addresses are matched by a plain SHA-256** of the lowercase address, so the database can match an account's confirmed address itself. It hides the address from a casual reader of the table, not from someone guessing addresses; the address itself is kept only as long as it is needed: a footer signup's until it is confirmed, a footer subscriber's until an hour after a definite push once the welcome is done (a full push goes by address, and a push still in flight may need another). IP addresses are keyed with `NEWS_TOKEN_SECRET` instead, because every IPv4 address can be tried.
- **Which consent wins** is one rule in `@nett/core` `news.ts`, mirrored in SQL and tested together: a late event (a webhook out of order) never undoes a newer choice, and at the same instant the withdrawal wins. An opt-in counts only for an address Auth has confirmed and never from the demo workspace; a withdrawal is always recorded.
- **"Confirmed" is Auth's word.** The opt-in check, the footer merge and recording a footer confirmation on an account all trust `auth.users.email_confirmed_at`. That holds only while hosted Auth confirms an address before setting it: `mailer_autoconfirm: false`, read from the project's public `/auth/v1/settings` on 10 Dec 2026. A project that auto-confirms would let anyone sign up with someone else's address and receive their news, so the setting is checked before news goes live ([email.md](email.md#before-news-goes-live)).
- **A withdrawn subscriber's contact for their address stays in Resend, unsubscribed,** so a Broadcast can never reach it; it is deleted only with the account (D-191). Any other contact Nett stored for a subscriber (an old address's, the one a merge did not keep) is deleted by its next full push, unless another subscriber holds it.
- **One rule decides what the sync does** ([email.md](email.md#the-syncs-contract)): Nett does nothing, or pushes only changed properties, only when the last report was a definite success at the current sync epoch, for the address and contact it has now. Everything else (a stop, a timeout, a failure Resend did not surely refuse, a merge, an address change, a consent change) is unknown, and an unknown subscriber gets a full push by address that also removes every other contact Nett stored for it. Every path that changes the address, the stored contact or the state moves the epoch. A model test checks the rule over seeded random histories, rather than one fixed order at a time.
- **Two pushes of one subscriber can overlap** (a change ends the hourly job's lease, so a confirmation's or an unsubscribe's own sync can run beside the job's), and Resend holds whichever landed last. Every report of a push (finished, failed or stopped) moves the row's sync epoch, and each push carries the epoch it claimed. Only the first report since a claim is recorded as what Resend holds; every push still on its way reports later, finds the epoch moved, and records what Resend holds as unknown (the contact it made or found is kept), so the row is due for a full push. A push whose answer was lost can still land after its own report, so its report holds the subscriber's next push back 2 minutes (`settle_until`), and that push is a full push by address: whatever landed late is overwritten. Comparing `synced_revision` instead is not enough: a report that finds the row unknown does not move it, so a push claimed after another's finish could still be recorded over it.
- **An unsubscribe made at Resend stands whenever Nett can tell it is the person's.** The webhook withdraws every subscriber the contact is about, including one storing it for cleanup and one whose push already deleted it. When the webhook is lost, a full push reads before it re-subscribes: a contact Resend surely held subscribed since the person's latest subscribe (and Nett's own last unsubscribe) found unsubscribed is the person's act, recorded as their withdrawal. **The one gap:** with the webhook lost and no such sure confirmation (a lost or overlapping answer since the person's latest subscribe), Nett cannot tell the person's unsubscribe from its own, and the person's latest choice in Nett stands: they are subscribed again. Skipping the re-subscribe instead would keep anyone Nett itself once unsubscribed from ever being subscribed again.
- **The news system path lives in `packages/server/src/news/system.ts`**, beside `system.ts` rather than in it, only because `system.ts` is at its size limit; it calls security-definer functions and nothing else.

Cost: a hash of every footer address that ever subscribed stays in the database, a person who withdrew stays a contact in Resend until their account is deleted, a full push reads each contact it knows before re-subscribing (a few Resend calls more, only for unknown rows), and the hash of an address Resend reported withdrawn is kept a year.

## D-189 The footer does the same work for every address, inside limits by address, by IP and by day

The footer must not reveal which addresses Nett knows, nor be usable to spam anyone or spend the day's budget (email.md, D-176).

- **Every valid address is treated alike:** a pending signup and one confirmation email, whether it is new, already subscribed or an account's. The answer and the work are the same, so neither the answer nor its timing tells anyone anything. Confirming again re-records consent with the wording shown.
- **Limits:** an address gets at most 3 confirmations an hour (after that the same "check your email", and no email); an IP at most 10 signups an hour (then "try tomorrow", honestly, since nothing was sent). The IP limit is the looser one because Sri Lankan mobile networks put many people behind one address. The address is Cloudflare's `CF-Connecting-IP`, else the last `X-Forwarded-For` entry (the platform's, after whatever the client sent), and an IPv6 address counts by its /64. Supabase's docs do not say which header a client cannot forge, so a go-live check compares the stored keys from two networks with forged headers (email.md); if a client could forge it, the per-address limit and the day's cap still bound the damage.
- **Turnstile on the footer is the real defence, and signups wait for it.** The per-IP limit is a second line: many addresses (a botnet, a cloud provider's range) defeat it, and one shared mobile address can trip it for honest people. So `NEWS_SIGNUP_OPEN` stays off until the footer form is behind Turnstile and the IP check above has passed.
- **The day's cap is reserved before Resend is asked**, atomically, so two signups at the edge cannot both pass. Confirmations, welcomes and tips share it, counted in UTC days as Resend counts its quota. A send Resend refused (a 4xx) is given back; one whose answer was lost stays counted. Over the cap the footer says try tomorrow, and welcomes wait for the next UTC day.
- **A browser post from another origin is refused,** and CORS allows `https://nettsavings.com` only, so another site cannot make its visitors sign addresses up from their own IPs. Mail providers' one-click POSTs and Resend send no `Origin`.
- **Tokens** are 32 random bytes, stored hashed, single-use and 7 days long. A second tap on a spent link says "confirmed" while the person is still subscribed, else "link expired". The confirmation email carries no unsubscribe link: it subscribes nobody, and ignoring it is the way to say no.
- **Every subscriber is welcomed once,** as D-176 says: after the first subscribe from anywhere (onboarding's save, Settings, a footer confirmation), inside the day's cap and exactly once (Resend's idempotency key per subscriber). A footer subscriber has no bank picks, so its welcome has no tips line, and its address is kept until the welcome is done.

Cost: a known address can be sent a confirmation it does not need (at most 3 an hour), and one lost answer from Resend costs a send from the day's budget.

## D-190 Unsubscribing is a signed link with no stored row, one click is never redirected, and Resend can only withdraw

- **The unsubscribe token** is the subscriber's id with an HMAC under `NEWS_TOKEN_SECRET`: nothing is stored, and a link works for as long as the subscriber exists. Changing the secret breaks every link already sent, so it is rotated only with that in mind.
- **One click** follows RFC 8058: every news email carries `List-Unsubscribe` pointing at the `news` function and `List-Unsubscribe-Post`, and the function answers a provider's POST with a plain 200, never a redirect. The visible link opens the website's page, whose button posts the same token; a GET of the one-click URL (a mail client opening it in a browser) is sent there too with a 303, and changes nothing, so a link scanner unsubscribes nobody. The withdrawal is synced to Resend at once; the hourly job finishes what that could not.
- **Resend's webhook** is checked by Svix's scheme over the raw body (5 minutes of tolerance) and applied once per delivery id. An unsubscribe in Resend, a permanent bounce and a complaint record a withdrawal; a temporary bounce is only counted. `unsubscribed: false` is ignored: an operator in Resend's dashboard is not the person, and consent comes only through Nett.

Cost: an unsubscribe link cannot be revoked on its own; a webhook delivered after 3 days could be applied twice (only its counters would double).

## D-191 A deleted account's Resend contact is queued as the account goes, named by account and contact

The deletion queues what it leaves at Resend (D-180) from triggers, in the same transaction as Auth's delete: deleting an account's subscriber row, which only the cascade from `auth.users` does, queues every contact Nett stored for it (the current one and any a merge or a push left for cleanup), and deleting the auth user queues the old addresses its pushes have not cleaned yet and, while what Resend holds for the account is unknown, its address. A failure to queue stops the deletion with the account still there, as D-165 asks, and no contact can slip through: one a push made but never recorded (its answer was lost) is the address's, and a sync that reports for a gone account queues what it made or may have made itself.

- **The subject is `<owner id>:<contact id>` or `<owner id>:<address>`**, so the hourly job can confirm the account is gone before it deletes the contact (D-180's rule for every kind); a subject it cannot read is given up at once. An address follow-up waits 2 minutes, so a request Resend may still be finishing lands first, then deletes the contact Resend has for the address.
- **A contact someone holds again is never deleted.** Resend keeps one contact per address, so when the address subscribes again before the follow-up runs, its sync finds the contact the account left and stores the same id. Storing it drops the queued deletion; a follow-up that finds a subscriber holding the contact, or a live subscriber with the address, leaves it alone and counts it `already_gone` (nothing of the deleted account's is left to delete). The deletion writes a tombstone before it calls Resend, so a push that finds the contact meanwhile does not settle on it; after the call, landed or not, every subscriber that stored it is left unknown and due, so its next push makes a new contact. The full push's own cleanup removes contacts the same way (`news/contacts.ts`).
- **The follow-up rules** (wait for the account to go, back off 1 to 16 hours then daily, give up after 7 days, stop without a failure when the job's budget runs out) are one module, `jobs/followups.ts`: billing's RevenueCat job and this Resend job both run through it, and sign-in's Apple job plugs in the same way.

Cost: a Resend contact can outlive its account by up to an hour, or by 7 days and an operator's step when Resend keeps failing. An address follow-up holds the deleted account's address (Resend finds a contact only by id or address) until it is done, or until an operator clears it once given up; it is queued only when a contact Nett never learned may be there.

## D-194 The picture check runs on the device too, so it takes the catalog as data

The reveal and the check of what a person typed run in the browser before sign-up (D-181), but `institutions.ts` reads the parser registry, which never ships to the browser. So `onboarding.ts` imports none of it: `parsePicture(input, catalog)` takes the catalog's rows (`INSTITUTIONS` on the server, the same rows as data on the web page and in the iPhone app's own catalog) and accepts only their banks and wallets. An unknown code and a card network's get the same answer (`not_bank_or_wallet`), so a device holding only the bank and wallet rows answers exactly as the server does. The browser imports `@nett/core/onboarding.ts` by its own path, never `@nett/core`, whose entry re-exports the parsers; a test walks the module's runtime imports and fails if they reach beyond `money.ts` and `planning/*`.

- **Strict, and every problem at once.** A key the shape lacks is refused rather than dropped, so a misspelt field never saves as missing. The answer lists every problem with its path and a code from `PICTURE_PROBLEMS`, so each app can point at the field. A list longer than its limit is refused without reading its items, which bounds the work on anything the server receives.
- **Amounts are more than 0.** A monthly payment of nothing is no payment, and it would sit in the plan as a reserved item that reserves nothing.
- **Savings and salary are compared only when both are valid,** so a bad salary is reported once, as the salary's problem. A fixed savings amount with no salary is allowed: the reveal asks for the salary instead.

Cost: callers pass one more argument, and a device needs the catalog's codes and kinds, which it already has for the tiles.

## D-195 Labels are trimmed and counted the way Postgres and Swift count

A label is checked in three places (the browser, the server, the iPhone app) and stored in a fourth (Postgres), so its rules use only what all four read the same way:

- **Trimmed of Unicode White_Space** at both ends (`\p{White_Space}` in JavaScript, `Unicode.Scalar.Properties.isWhitespace` in Swift), not each language's own idea of a space: JavaScript's `trim` drops U+FEFF and Swift's does not. The trim scans in from each end; a trim regex such as `/\s+$/` backtracks quadratically, and a long padded label took 24 seconds to check.
- **1 to 40 code points** after trimming: what Postgres's `char_length` and Swift's `unicodeScalars.count` count. Graphemes would match what a person sees, but each platform segments them with its own Unicode tables, which change between versions; JavaScript's `length` counts UTF-16 units, so an emoji would count twice.
- **One line, and shown as it is.** No control characters or lone surrogates (`\p{Cc}`, `\p{Cs}`): Postgres refuses NUL in text, so the save would fail at its last step. No line or paragraph separators (U+2028, U+2029) inside a label: they are White_Space, so at either end they are dropped like a trailing newline, but inside they break it onto two lines. No bidirectional controls anywhere (Unicode's Bidi_Control: the marks U+061C, U+200E, U+200F, the embeddings and overrides U+202A–U+202E, the isolates U+2066–U+2069; `\p{Bidi_Control}` in JavaScript, `isBidiControl` in Swift): they can show a label as other than what it holds, a right-to-left override turning "Rent" around on screen. No zero-width space, word joiner or byte order mark (U+200B, U+2060, U+FEFF), anywhere: they are not White_Space, so no platform should trim them, but Swift's `CharacterSet.whitespacesAndNewlines` drops U+200B. The zero-width joiner and non-joiner stay, because Sinhala conjuncts and emoji sequences need them.

Cost: a label of emoji built from several code points each (a family, a flag) is refused before 40 symbols show on screen.

## D-196 The estimate knows a time zone only by its exact IANA name

`estimateSafeToSpend` must give the same date on the web, the server and the iPhone, but JavaScript's `Intl` reads more than Swift's `TimeZone(identifier:)` does: offsets (`+05:30`) and names in any letter case (`america/new_york`). And Swift reads more than `Intl` in other ways: fixed offsets written as names (`GMT+5`, `UTC+05:30`) and ICU's abbreviations (`PST`, `IST`). So the estimate reads a zone as given only when it is `UTC`, `GMT` or an IANA Area/Location name (at least one `/`), `Intl` knows it, and `Intl` does not write it back differing only in letter case; the Swift port checks the same shape and case before `TimeZone(identifier:)`. IANA's one-word legacy links (`Japan`, `EST5EDT`) read as Colombo with the abbreviations: no device reports one. Anything else reads as Asia/Colombo, the fallback planning already uses for an unknown zone, and vectors pin each case. `localDate` is unchanged; the check lives in `onboarding.ts`.

- **Names an engine rewrites stay as given.** V8 (Node, Deno) writes `Europe/Kyiv` as `Europe/Kiev` and `Asia/Kolkata` as `Asia/Calcutta`, and Apple's zone list may hold either spelling (macOS's lists `Asia/Calcutta`). Requiring the written-back name to equal the input would put those people on Colombo's dates on the server, so only a difference in letter case counts as a slip.
- **Known limit:** a name that is both mistyped in case and rewritten by the engine (`europe/kyiv`) is read as Kyiv by V8 and as Colombo by Swift. Devices report names as their zone database writes them, so such a value only comes from a bug.

Cost: one `Intl` lookup per estimate.
