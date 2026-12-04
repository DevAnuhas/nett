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

Incidental findings in generated files (`eqeqeq`, nullish coalescing, strict booleans, inline style objects, constructed context values, array index keys) were fixed in the code, not exempted. Everything outside `components/ui/**`, including nett's wrappers in `components/nett/**`, passes the full lint.

No default shadcn look: its CSS variables (`--background`, `--primary`, `--destructive`, …) are defined in `apps/web/src/styles/tokens.css` on top of the nett palette (single source; `destructive` is nett's careful ochre, not red), Tailwind's type scale is set to nett's sizes, focus rings are solid 2 px with offset (shadcn's `ring/50` fails non-text contrast), and button sizes keep 44 px touch targets. `next-themes` is not used; nett's inline theme script owns `data-theme`. Cost: future `shadcn add` output must be reviewed against these customisations; `vaul` is in maintenance mode upstream (watch for iOS regressions).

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

The independent review found that ingest inserted the original before checking the sender allow-list, so anything a misconfigured Shortcut forwarded (including one-time codes worded without "OTP") was stored verbatim as `ignored`. The sender check now runs first and a non-allow-listed text is dropped without storage; only the outcome is audited. The OTP detector also covers "login/security/authentication code", "TAN" and "never share this code" phrasings.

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

The new title comes only from what nett knows:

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
  - nett, for scheduled work
- **Hidden:** the labels nett gives its own parts ("Scheduler", "Push dispatcher", "Demo seed", "Demo sign-in"), and an unnamed OAuth client's id.
- **Kept for tools and tests:** the raw action, as `data-action` on the row only.

The label test renders every emitted action with every actor (nett's own actor labels are scraped from the source) and every outcome. It fails on any action id, snake_case word, `cron.`/`web.`/`mcp.`/`ingest.` name, UUID or actor-type code. Cost: J10 asserted the raw `mcp.get_balances` / `mcp.resolve_question` text in the log. It must now assert the labels ("Agent read your balances", "Agent answered a question") or `[data-action="mcp.get_balances"]`.

## D-046 Sign in with a 6-digit email code; say which limit and when

The owner could not sign in on his iPhone. A magic link opens Safari, so the installed app stayed signed out. And the screen said "Too many sign-in emails. Wait a minute" when the real limit was project-wide and hourly.

- **The code is the primary sign-in.** One email carries the 6-digit code, big, and the one-tap link underneath. The code is verified in a server action, so the session cookies land in whichever app or browser asked. "I have a code" takes a code requested on another device. Codes are 6 digits and live 15 minutes (`mailer_otp_length`, `mailer_otp_exp`).
- **Templates and settings are reproducible.** `supabase/config.jsonc` and `supabase/templates/` drive local Supabase. `scripts/auth/push-email-config.ts` sends the same six values to the hosted project: dry run by default, only those keys. The orchestrator runs it against production.
- **Two limits, two messages.** Supabase answers both with `429 over_email_send_rate_limit`. The message tells them apart: "you can only request this after N seconds" for the same address, "email rate limit exceeded" for the hourly limit. The first is counted down in real seconds. For the second, nett logs when it asked for each email (`nett.auth_email_sends`: no address, no user), and says "try again after <oldest send in the last hour + 1 hour>". That is never earlier than the truth for a sliding window or a token bucket. With nothing logged (another sender used the quota) it says "within the hour". The browser formats the time in its own zone.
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

**Amended (3 Dec 2026): email links use the implicit flow and land on "Continue to nett".** Every link the owner tapped on his iPhone ended "expired or already used". Production showed why: his PKCE flows were verified at Supabase (`auth_code_issued_at` set, 17 to 20 seconds after each request, so not a scanner) but never exchanged. The link opened in a browser without the PKCE code verifier: the mail app's own browser, or Safari after asking from the Home Screen app. The template cannot change on the free tier, so the link stays Supabase's `/verify`. What changed:

- **The email asks for the implicit flow.** `@supabase/ssr` always sets `flowType: 'pkce'` (0.12.7 overrides any `auth.flowType`), so the email is sent from a plain `supabase-js` client with `flowType: 'implicit'`, no storage and no session. `/verify` then redirects to `/auth/continue` with the session tokens in the URL fragment, and any browser on any device can finish it.
- **An interstitial POST, not an automatic GET.** The landing page clears the fragment at once and waits for a tap on **Continue to nett**, which posts the tokens to `/auth/continue/session`. That handler checks the `Origin` (no other site can post), verifies them with Supabase and sets the cookies. A tap, not a script, signs the browser in. (Corrected 4 Dec: the tokens do reach history. See "Hardened" below.)
- **Prefetch is still possible, until custom SMTP.** `/verify` spends the one-time token on any GET, so a mail scanner that fetches the link first spends it. Nothing in the app can stop that while the template is Supabase's. The screen then says so ("already used or has expired: mail apps and link scanners sometimes open a link before you do") and points to a passkey first. J14 pins it: prefetch, then open.
- **Custom SMTP would close it.** With templates editable, the email can link to a page of nett's own, so a GET spends nothing and a scanner cannot use the link up. The 6-digit code (codes on) avoids links altogether. (Corrected 4 Dec: not `/auth/confirm` with a lookup, which was an oracle; the design is under "Hardened".)
- **Copy never sends people for a new link first.** Each email spends the hourly limit (two an hour on the built-in mailer), and a new link fails the same way where the first did.
- **Kept:** codes off, passkeys and the passkey offer after an email sign-in (now set by the POST), the limit messages, `/auth/callback` for PKCE links already sent (with the "didn't work here" copy where the verifier is missing), and `/auth/confirm` (retired 4 Dec, see "Hardened").
- **Configuration:** Supabase must allow redirects to `<site>/auth/continue`. Locally it is listed in `supabase/config.jsonc`; the hosted project allows any path on its Site URL's host, which covers it (to check once, read-only, before relying on it).

**Hardened (4 Dec 2026), after two independent security reviews.** The first found two things in the amendment wrong; the second (review-6) found the first round's `/auth/confirm` page was worse than what it replaced.

- **The fragment stays in history.** `replaceState` clears the address bar and the tab's history, but the browser's own history database keeps the URL it navigated to (Chromium's History DB, checked), and that history may sync to other devices. A mail scanner or proxy that fetches `/verify` gets the whole session in the `Location` header, not just a spent token. The session's refresh token stayed the browser's, and GoTrue still exchanges a refresh token one rotation old, so any copy stayed usable indefinitely (checked: exchanged from outside the browser after the tap).
- **Login CSRF through the page itself.** The `Origin` check stops other sites posting, but `/auth/continue` posts whatever session its fragment carries, from this site. Anyone with an account (production creates one on email sign-in) could send a link carrying their own session, and one tap signed the visitor into it.
- **A link-guessing oracle** (review-6). The first round gave `/auth/confirm?token_hash=…` a GET that named the account for a live hash. GoTrue's hash is `sha224(email + 6-digit code)`: a million values for a known address, and the GET answered without GoTrue's throttle, so a live link could be found by guessing (238 guesses a second on a synthetic account) and the account taken over.
- **A masked address** ("o•••@gmail.com") was beaten by any address with the same first letter and domain, and an ended session's access token kept working in the app for up to an hour, because `getClaims` checks only the signature.

What is in place now:

- **The tap swaps the session.** The page posts only the access token. Auth verifies it, the link's session is ended (`/logout?scope=local`: its refresh token is gone), and a fresh session is minted on the server, the way demo sign-in is (Admin `generate_link`, then `verifyOtp`), whose tokens were never in a URL. If the link's session cannot be ended, nobody is signed in.
- **The full address is shown, and only a recent email-link session is accepted.** The button reads "Continue as <full address>" (from the token, unverified, display only). The server accepts only a session an email link made at most 15 minutes ago (`amr` method `otp`, which refreshing keeps; sign-up confirmations carry `otp` too, checked), whose `sub` is the user Auth reports, and never the demo workspace (anyone can hold a fresh demo session). A refused session is ended as well. **This names the account so the person can refuse it; it does not make login CSRF impossible:** a session the sender made for their own account from a fresh link passes every server check.
- **An ended session's tokens stop working at once.** `getSessionUser` asks `nett.session_is_active` (migration `20261204100200`: security definer, search path pinned, for `nett_app` and `service_role` only) whether the token's session still exists, once per request, and treats an ended session as signed out. An error (Auth or the database not answering) is unknown, not ended: nobody is signed in, nothing is ended, and the page shows its error state. **Deploy order: apply the migration before deploying the web app.** Without it no signed-in page loads until it is applied. (Review-8 found the first version read an error as signed out, so `/auth/session-ended` then ended the live session for good: a database blip, or a web deploy ahead of the migration, signed everyone out. Checked on a local stack.) `requireUser` sends a signed-out browser through `/auth/session-ended`, which clears a dead session's cookies (the proxy reads only the signature and would otherwise loop the browser away from `/sign-in`); a live session, or one that could not be checked, is left alone there. Sign out ends every session of the account (supabase-js's default global scope, checked with two browsers), so a copied token dies with it.
- **`/auth/confirm` is retired, and nothing looks up a token hash, ever.** A GET verifies nothing, looks nothing up and sends every request to `/sign-in` keeping a safe `next`: the same answer for a live hash, a made-up one or none (J14). The lookup function and its migration are gone (never in production). The journeys sign in the way a real email does: an Admin-minted `/verify` link, then Continue on `/auth/continue`.
- **When custom SMTP lands**, the email links to a nett page whose GET reveals nothing about the hash and whose POST verifies it through GoTrue (throttled by GoTrue itself, never by a lookup of ours), then hands the session to the same "Continue as" step and swap as today. A scanner's prefetch then spends nothing and no session ever sits in a URL.
- **An outage is not a spent link.** When Supabase Auth, or the database behind the demo check, cannot be reached, or Auth throttles the server (429: its per-IP limits count every server-side call from the host's IP), the page says sign-in could not be reached (`link-unavailable`), not that the link was used.
- **A tap restarts the address's resend interval.** Minting the fresh session sets the account's `recovery_sent_at`, so asking for a new link for that address within the interval (60 seconds by default) is refused although no email was sent (checked: a second browser asking right after a tap). The refusal no longer claims a link was sent: it says the address asked for a link or signed in a moment ago.
- **What is left, known and accepted for now:**
  - **A link scanner's own session never ends.** A scanner (or proxy) that fetches `/verify` holds a live session nobody ever taps, so it is never swapped or ended. Only Sign out, which ends every session of the account, clears it, and the owner has no reason to know to do that. Only custom SMTP with the design above closes it. Custom SMTP was declined (D-036): this is one of its costs, for the owner to weigh.
  - **Supabase's own APIs check only a token's signature**, so an ended session's access token is accepted there until it expires (an hour). They expose no nett data: the Data API serves `public` and `graphql_public` only (checked in `supabase/config.jsonc`, not on the hosted project), and the `originals` bucket has no storage policies.
- **Copy:** a failed link says what happened (used or expired, perhaps by a mail app or link scanner; or sign-in could not be reached), then offers a passkey, then one new link. "Open it in Safari" is gone: the first open spends the token, and links now work in any browser.

## D-047 The iPhone Shortcut ships prebuilt and filters on content

The owner tried the hand-built Shortcut on a real iPhone and gave up: about twenty actions typed by hand. nett now ships one signed shortcut, "nett" (`apps/web/public/shortcuts/nett-v<n>.shortcut`, built by `scripts/shortcut/generate.ts`, `docs/shortcut.md`). The user taps **Add the nett Shortcut**, pastes a token once and makes one Message automation whose only action is **Run Shortcut → nett** (iOS 26; on iOS 27 the shortcut carries that trigger itself, v4 below).

- **Token by import question.** The token's Text action is wired to an Import Question, so Shortcuts asks for it once, when the shortcut is added. One signed file serves every user, and no token is ever embedded in a file.
- **Content, not sender.** Message automations cannot pick bank senders, and some pass no usable sender (an empty one, or a contact's name). The shortcut stops unless the text matches the **bank alert pattern**: the union of the content signatures each bank plug-in declares per alert type, next to its templates. A parser can only return declared types, so a new template without a signature fails the type check and `shortcut-patterns.test.ts`.
- **Signatures span whole templates (v3).** The independent review showed fragment signatures let `I took 5000 from your card ending 1234 lol` leave the phone. Each signature now covers its template's merchant, amount, date, time and card ending (or Sampath's head and closing date), proven against every fixture, the scenario corpus, lenient forms and generated alerts. A personal text can still be written to look like an alert, so the guide says what is true: the shortcut only sends texts that look like a bank alert, and nett keeps only real alerts and never stores anything else.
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
- **A number never vouches for a text.** A sender made only of digits and phone punctuation (`+ ( ) . -` and spaces, at least one digit: phone numbers and short codes of any length) is dropped unstored, like a non-bank text. Found by the independent review: a stranger who knew the owner's number and the ComBank template could otherwise create estimates, and a fake "cancelled" alert could void a real pending purchase. A number longer than 32 characters stays a number (cut to length), so it never becomes "no sender".
- With no sender, or a contact's name (contacts are people the owner chose), the text is stored only when exactly one of the user's banks reads it as an alert. It is stored under that bank's sender id, so the same alert with and without a sender is one message. None, or more than one, and it is dropped: a guess is never stored.
- Non-bank texts are still never stored, OTPs are still dropped first, and the audit records a bank sender id, `none` or `other`, never a contact's name or number. Names longer than 32 characters count as no sender instead of a 400.

## D-049 Questions group by the rule their answer would teach

A real four-month history import raised about 300 questions, one per payment. Nobody answers that many, and most were the same few merchants. Open "what was it?" questions now group, and one answer files a whole group and saves the rule (contracts-5 §A, ARCHITECTURE §6.4).

- **One pattern function.** The group key and the rule come from the same `subjectPattern`, so a rule derived from any member matches every member (a property test over every non-tag action, transfers included). Direction and currency always split groups; so does the question kind, with `#<kind>#<currency>` added to the key only when a key actually splits.
- **Merchant rules are no longer scoped to a place, even for transfers.** A merchant group spans places (the key has no place), so a transfer rule scoped to one place would miss members. Instead a transfer rule never applies to a transaction on the place it transfers to. Description rules stay scoped to their place, and so does their key.
- **Keys are stored and kept in step by the engine**, not computed by SQL: the normalisation lives in TypeScript, and a statement row confirming an SMS can change the subject. Questions raised before the migration need `scripts/backfill-question-groups.ts`, run once after deploy.
- **A group answer is every member's answer.** Each member is answered and filed exactly as `answerQuestion` would (full confidence, not the 95 a rule application gets), then the rule is saved once from the newest member and stamped on every member, so Undo sends them all back (`rules.source_group_key`; for a single answer the answered transaction still stays). It is all or nothing, and it always saves a rule: a group answer that saves none would be a bulk edit with no Undo.
- **An option is read against the question the client saw** (design review 2). Option ids are positions ('a'..'d') in one member's list, and the newest member can change between reading the queue and answering (a newer payment, a moved ranking), so "a" could file the whole group, and save its rule, under another answer. The web sends the option's action as a custom answer; MCP `resolve_group` sends `optionId` with `questionId` (the representative it read), which must still be an open member. Every member stores the action it was filed with, never `{ optionId }`, which would name a different answer in each member's own list.
- **Singles keep a share of the queue** (design review 2). With more groups than the limit, every single question was hidden; while there are groups, `min(10, singles, limit - 1)` slots stay for singles.
- **Progress never goes backwards** (amended in design review 2; this replaces both the contract's formula and the first fix). Counting from the oldest open group's creation moved the start of the backlog with every answer: two imports showed "1 of 4", then "0 of 2" after one more answer, and answering a single question raised both numbers. Now every question records when it left `open` (`resolved_at`, set by a trigger, so auto-resolved and superseded questions have it too), and progress is rebuilt from how many questions of each group were open over time: the backlog is the run of overlapping groups that reaches today; total = keys that formed a group (two or more open at once) in it, taught = those with no open group now. Answering a group raises taught, a single changes nothing, new groups raise total, and only Undo lowers taught (a group taught in an earlier, finished backlog comes back as a new one: total + 1). Questions resolved before the migration take `answered_at`, or `created_at` when there is none, which can only shorten old groups. Cost: the queue reads one row per group key and instant (raised or resolved), not per question.
- **History never pushes.** A statement import's question about a payment more than 14 days before the import (owner's day) sends no instant push; it stays urgent, so it still sorts first and counts in the digest. SMS questions are unchanged, and questions without a transaction push as before.
- **Today's list is kept.** `review.listOpenQuestions` is the one-by-one list the Questions screen and the demo seed read; `getReviewQueue` returns the groups. UI run 5 builds the group view.

Cost: a group answer rewrites each member's lines in one transaction (fine for the tens to low hundreds a group holds); the stored key is one more thing kept in step on every posting; and an owner's queue reads every open question to group it (the queue was already capped at 200 shown).

**Accepted breaking change (3 Dec 2026):** MCP `get_review_queue` now returns `{ groups, singles, progress }` instead of `{ questions }`. An agent built against the old shape stops finding its questions. nett is pre-1.0, the owner's own agent is the only client, and the tool description documents the new shape, so no compatibility field is kept. An independent review flagged it, and the orchestrator accepted it.

## D-050 Banks and wallets come from one registry, checked against CBSL, with logos taken safely

**Registry.** `packages/core/src/institutions.ts` lists the institutions a place can belong to:

- **Banks.** Every bank on the Central Bank of Sri Lanka's lists of licensed commercial banks and licensed specialised banks that may take deposits from the public. Checked on 3 Dec 2026 against both lists, "as at 1st December 2026" (URLs in `docs/brand-sources.md`).
- **Wallets.** Dialog Genie, FriMi and PayPal.

`accounts.bank_code` stores the code, now on wallets too. `createAccount` / `updateAccount` refuse a code that is unknown or of the wrong kind.

**What the CBSL check changed:**

- **Confirmed:** all 19 banks the owner listed are licensed. "HDFC Bank of Sri Lanka" is CBSL's "Housing Development Finance Corporation Bank of Sri Lanka". "Pradeshiya Sanwardhana Bank" links to rdb.lk, the Regional Development Bank's old site.
- **Added:** the nine other licensed commercial banks (Bank of China, Citibank, Deutsche Bank, Habib Bank, Indian Bank, Indian Overseas Bank, MCB Bank, Public Bank Berhad, State Bank of India) and the State Mortgage & Investment Bank, a specialised bank. A picker missing someone's bank forces a wrong choice, and "licensed and takes deposits" is a rule anyone can re-check. Whether a bank serves retail customers is not.
- **Left out:** Sri Lanka Savings Bank. CBSL has told it to stop taking deposits while National Savings Bank absorbs it.
- **Not covered:** licensed finance companies also take deposits. They are not banks, and they stay out until someone needs one (follow-up).

**Badges never overclaim.** A bank's badge is derived from the parser registry: "SMS + statements" for ComBank and Sampath today, "Manual" for every other bank and wallet. The owner asked for "Statements & manual" on every non-parser bank, but that would promise statement import nett cannot do. A bank's badge changes by itself when its parser lands.

**Logos.** Each logo is the institution's own mark, from its own website or press kit, stored in the repo and never hotlinked. Sources and dates are in `docs/brand-sources.md`.

- **Pipeline (`scripts/logos/import.ts`):** each download goes into a fresh temp directory. SVGs are optimised with svgo 4.0.0, then refused if anything could run, load or embed (`svgProblems`). Rasters become PNGs at most 80 px on the longest side, twice the 40 px tile.
- **Ongoing check:** `assets.test.ts` re-checks every committed SVG, and checks that the registry and the folder name the same files.
- **Rendering:** logos render only through `<img>`, which never runs scripts or loads anything.
- **Opened on their own:** a logo URL opened directly is a document on nett's origin. So `/institutions/*` is served with `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` and `X-Content-Type-Options: nosniff` (`lib/institutions/files.ts`, checked by S02). `<img>` rendering is unaffected.
- **The tile:** each logo sits on a white plate with a hairline, in both themes, because logos are drawn for white. A square mark (emblem, symbol, app icon) is used when the site publishes one; otherwise a compact lockup. Nothing is cropped or recoloured.
- **Monograms:** a monogram tile shows instead of a logo that would be illegible at 40 px or blurry. It also shows when the site refused automated downloads. Pan Asia and Union Bank serve bot challenges, which nett does not get around. HBL, IOB and FriMi did not serve one. 23 institutions have logos, 9 have monograms.

**The picker.** A select-only combobox (`[combobox] "Bank"` / `"Wallet"`) opens a dialog: a bottom sheet on phones, a popover from 768 px. Inside is a `[searchbox]` over an ARIA listbox, which a native `<select>` could not hold: it needs tiles, badges and search.

- **Keyboard:** focus stays in the search field; arrows and Page keys move the active row (`aria-activedescendant`); Enter chooses it and never submits the form.
- **Search:** every typed word must start a word of the name, the short code or an alias. An exact short code ranks first, then names that start with the query.
- **No default bank:** the old select pre-chose ComBank, which quietly filed accounts under the wrong bank.
- **Wallets:** they have no card or account number, because nothing reads them from SMS or statements. They hold rupees or US dollars (PayPal).

## D-051 Dark mode is the owner's "Deep forest", told apart by hairlines, and disabled stays readable

**Dark palette: "Deep forest", the owner's pick (UI run 6).** A deep green-black harmonised with the mint, chosen by him from options shown to him. It replaces the design-review-2 near-black (`#070b09`, `#0d1310`, `#121a16`, text `#e6ede9`, muted `#a2b3a9`).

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
- **Progress** is the section heading: "Teach nett: <taught> of <total> merchants", with a thin bar. Groups answered here count until the server's own count includes them. The server reports no progress once no group is open. Rather than vanish at the moment everything is taught, the heading stays at "<total> of <total>" for the rest of the visit. The page therefore always renders the group list, which keeps its state through the refresh that follows each answer. It shows nothing only when there are no groups, no progress and nothing was answered in this visit.
- **Sheets and focus.** On a phone, "Something else" (and every shared sheet) moves focus inside when it opens, so Tab and screen readers stay in it. Closing it returns focus to the control that opened it. These sheets open from state, not a Radix trigger, so Radix alone left focus on the page body.
- **Links:** a `?q=<id>` link opens the one-by-one list, because a linked question may be a group member the grouped view does not list on its own.
- **Counting:** Home's card shows the top group. A group counts once in Home's title and the nav badges, because it is one answer.

**Cost to the journeys:** group cards are `[article]`s (contracts §C), so "the first article" is no longer the singles' front card. The `questionOnTop` helper (J3) must look inside the `One at a time` region.

## D-054 No native form controls, and a test that keeps it that way

The owner's rule after real use: nothing in the web app may look like the operating system drew it. A native `<select>` or date input looks different on every OS, ignores the theme, and on a phone opens a system picker nett cannot style, label or test.

**The primitives** (`components/nett/`, all keyboard and screen-reader complete):

- **Select**: a `[combobox]` named by its label that opens a bottom sheet on phones and a popover from 768 px, over an ARIA listbox (`ChoiceList`: arrows, Page Up/Down, Home/End, Enter, optional search). The bank and wallet picker is the same list. A `chip` variant serves filter rows; a `name` submits the value as a hidden field.
- **DatePicker**: the same trigger and popup around a month grid (WAI-ARIA date-grid keys, min/max, Clear). Dates stay `YYYY-MM-DD` strings computed in UTC, so no time zone can shift a day.
- **Switch** (`SwitchField`, 50 × 30, label and consequence beside it) and **Segmented** (the existing toggle group). Segmented keeps its name; there is one segmented control.
- **ConfirmSheet**, **ActionButton** and the toast helpers (`lib/feedback/`) are D-055.

**The guard is a unit test, not a lint rule** (`lib/guards/native-controls.test.ts`). oxlint can forbid an element but not an attribute value such as `type="date"`, and a JS plugin would put a second lint engine on the pre-push path. The test globs every non-test `.tsx`/`.jsx` under `apps/web/src`, blanks comments (keeping line numbers), and fails on `<select>`, `<option>`, `<datalist>`, `<progress>`, `<meter>`, an input of type date, datetime-local, time, month, week, checkbox, radio, range or color in any quoting, and the retired Radix Select import. The failure names the file, line and what to use instead. Its matcher has its own tests, including what it must allow.

- **Allowed:** text, number, search, file and hidden inputs, which nett styles itself. Number fields keep `[spinbutton]` (J05 types shares) but lose the browser's spinner; search fields lose the browser's clear button (`globals.css`). File inputs are `sr-only` behind a nett button (statement import, receipt photo).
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

The owner typed "iPhone 14 Pro" in Settings → **Create device token**, followed **Set up the Shortcut**, and **Add the nett Shortcut** silently made a second device, "iPhone", whose token his shortcut then used. Two devices, and no way to tell which token the shortcut had.

- **The guide sets up the device its link names.** Settings → **Set up the Shortcut** opens the guide with `?device=<id>`. When no shortcut has used that device yet, "Add the nett Shortcut" re-issues its token (`reissueDeviceToken`), copies it, and the step names the device. Without a link, or for a linked device a shortcut already uses, it makes a new device ("iPhone", "iPhone 2", …) and the step says that name (`guideDevices`).
- **Only the link, never a guess.** A first version also re-issued, without a link, the newest device no shortcut had used. Review showed that kills a token another phone is about to use (a second phone, a hand-built setup), and the shortcut shows nothing when it gets 401: alerts would stop silently. A device made on the page, by step 1 or by hand, never becomes the device a later tap re-issues either.
- **Why re-issue.** A token is shown once and stored as a hash, so the guide cannot copy the one Settings showed. Re-issuing gives the same device a token to copy; the one Settings showed stops working.
- **Why it is safe enough.** Only a device never heard from (`last_used_at is null`) is re-issued, in one `update`, so a device heard from in between keeps its token (`conflict`), and the guide then makes a new device instead of asking again. Revoked, unknown and other people's devices are `not_found`; the demo is refused.
- **Not chosen.** Carrying the Settings token to the guide would hold a secret in the page or browser storage, and a reload loses it anyway. A name field in the guide would make the one tap two; the name typed in Settings is kept instead. The owner decides both (the guide's wording is listed for him).
- **Which device the shortcut uses.** Settings → Devices says it from each device's own `last_used_at`, which the token lookup sets on every accepted request (test alerts included): "Used by your shortcut · last seen <local date, time>", or "Not used by your shortcut yet". Nothing is guessed. The date is the owner's local one (it used to be the UTC date).
- **Tidying a setup that already made two.** `renameDevice` and `revokeDevice`: keep the device the shortcut uses, give it the typed name, revoke the other. A DB test runs exactly that merge.

Cost, in the linked flow only:

- The token Settings showed stops working when the guide re-issues that device. If it was already pasted into a hand-built shortcut and nothing was sent yet, that shortcut gets 401 and fails silently. Step 1 says it replaces the token shown when the device was added.
- Reloading the guide on `?device=X` and tapping again re-issues X again while nothing has been sent with it: a shortcut that already took the first token and has not sent yet then fails silently on 401. Fixing it needs a one-time re-issue flag on the device (a migration); the owner decides whether it is worth it.

## D-057 Start over, and nett counts from a chosen day

The owner's four-month history import buried him in questions about spending he cannot remember. He wants nett to count from 1 Nov 2026, and a way to start again. His words decide: the wipe and keep lists, "Track from" defaulting to the 1st of the current month, statement rows, SMS and questions before it left out, the opening balance as the running balance at the end of the day before, Start over in Settings confirmed by typing "start over", and "nett starts counting from 1 Nov". Everything else below is engineering, or a proposal marked for him.

- **One reset, one list.** `workspace.resetWorkspace` (app) and `scripts/reset-workspace.ts` (operator) run the same `nett.reset_my_workspace`. The wipe is `nett.wipe_owner_rows`, shared with the demo reset, over every owner table except `nett.workspace_kept_tables()`. A table added later is wiped unless kept, and a test fails until it is classified on purpose. Tables with no owner (today only `auth_email_sends`) are listed too (`WORKSPACE_UNOWNED_TABLES`, with why), so every `nett` table is wiped, kept or ownerless, exactly once, and one keyed by anything but `owner_id` cannot slip past. `ingest_rate` is kept with the devices (their rate-limit counters, not ledger).
- **System places come back as for a new user** (`bootstrap_owner`), so a second reset leaves the same content; their ids change each time.
- **The statement cut** is a pure core step after the whole file self-checks (a broken row before the start is still held). The leading rows dated before the start go (bank statements are in date order; a later row dated earlier stays, since dropping it would break the running balance), the statement opens on the start day with the printed balance of the last earlier row, and the rest is planned as before. Rows are renumbered from 0, because `seq` is a row's index everywhere downstream; fingerprints do not use it, so overlapping statements still deduplicate. A statement ending before the start is held `before_track_from`; one that ends after it with no rows from it imports nothing but sets the opening.
- **Dates:** a statement row's own date decides (the running balance follows it). A purchase bought before the start but posted after is recorded, because the balance needs it, and is never asked about. An SMS uses the alert's own time, else when it arrived.
- **Never asked:** `persistQuestion` returns null for a transaction dated before the start, whatever the path, so `raiseQuestion` may return null too (planning then sends no payday notification). One door, rather than a check in each flow.
- **New owners** keep `track_from` null until onboarding's first step continues (it saves the default) or Settings saves a date. A database default would have dated every existing owner, and every test and journey that imports past months.
- **Typed confirmation:** the shared ConfirmSheet (D-055), destructive, with the typed phrase "start over". Case and spacing are forgiven by the sheet's own rule (`matchesTypedPhrase`), since an iPhone keyboard capitalises the first letter. The sheet hands over no text, so the screen sends the phrase once it was typed, and the server action refuses any call without it.
- **The script holds SMS in memory only and replays them after the wipe.** Ingest stores an SMS only for a bank the owner has (D-030), and the wipe removes the accounts, so a replay into the empty workspace would drop every message, with no copy left. `--restore-accounts` re-creates the owner's money accounts from an in-memory snapshot (kind, name, bank, currency, mask and card or account aliases; no balance, no ledger) before the replay, and `--keep-sms-since` without it is refused. Because those SMS exist nowhere else between the wipe and the replay, the read, wipe, restore and replay are one transaction (a failure anywhere leaves everything as it was), the owner's phones are locked for its length so a live SMS is not wiped unread, the dry run is the same transaction rolled back, and `--apply` rolls back unless every kept SMS is stored again or was before the start (review 7).
- **Audit:** the reset writes one `workspace.reset` entry with counts. The web also writes `web.start_over`, as every web mutation does. The script's replay is audited as `ingest.sms`.
- **No native date input** (the owner's rule, D-054): the Track-from date is the shared DatePicker, any day up to today (`max`); the server refuses a later one too.
- **Contract changes for the native app** (`apps/ios` and its API read these; nothing removed or renamed):
  - `ProfileView.trackFrom: string | null`: the first day nett counts (YYYY-MM-DD), null when none was chosen (everything counts). `updateProfile` takes `trackFrom` (today or earlier, else `invalid_input`).
  - `ImportStatusView.trackFrom: string | null`: the same day, beside the imports.
  - `ImportSummary.beforeStart: number`: rows dated before the start, left out. Summaries stored before this change read as 0.
  - `HeldReason` gains `{ kind: 'before_track_from'; message; trackFrom; lastRowDate }`: the statement ends before the start and nothing was imported.
  - `IngestSmsResult.detail.outcome` gains `'before_start'` (with status `dropped`): the SMS was about a day before the start and was not stored. Devices still only see `{"status":"dropped"}`.
  - `raiseQuestion` (and `persistQuestion`) return `string | null`: null when the question is about a payment before the start and was not raised.
  - New use-cases: `workspace.resetWorkspace(ctx, { trackFrom })` (refused in the demo) and `workspace.workspaceCounts(ctx)` (counts only).
  - MCP: `get_import_status` returns `trackFrom`; `import_statement`'s description says what happens to earlier rows.

**Proposed, for the owner to decide:** a later edit to the date applies to statements and SMS that arrive afterwards, and nothing already recorded moves. Also the Settings and onboarding copy beyond his words (including the line when no day is set: "nett counts everything you've added. Pick a day to start counting from."), Start over's place (before Sign out) and its lists' wording, and whether the script should restore the accounts or leave them for onboarding.

## D-058 One rule for reading typed numbers: a comma only between thousands

Typed prices, quantities and profile numbers used to strip every comma before reading digits. "35,4554" as an MMF unit price became 354554, and "2,5" as a goal quantity became 25: a decimal comma, as some keypads type it, silently scaled the value by 10ⁿ. Amounts were already safe, because `parseAmount` checked the shape first.

- **One rule, in core:** `readDecimal` (`packages/core/src/money.ts`) accepts a comma only between groups of three digits, and the first group can't start with 0. Anything else with a comma is refused as `misplaced-comma`, never guessed: "2,5", "35,4554", "1,00,000", ",5", "1,", "0,500". `parseAmount`, the Plan `parseScaled` and the profile number parser all use it.
- **`parseAmount` reads exactly what it read before,** except for a zero-led group like "0,123", which it now refuses. Review-12 compared old and new over 2.1M generated strings, 9.77M exhaustive short strings and every amount token in the bank fixtures, and found no other difference.
- **Forms say how to write it:** "Use a dot for decimals, like 2.5, and commas only between thousands, like 1,250". This is a proposal; the owner confirms the wording.
- **Not solved by parsing:** "35,455" is three digits after a comma, so it reads as thirty-five thousand. Showing what nett read before saving is the owner's product call.

## D-059 MCP answers 503, not invalid_token, when the key set is down

`packages/mcp/src/auth.ts` treated every jose error as a bad token. When Auth's key-set endpoint answered 5xx/429 or junk, or timed out, jose 6 threw a bare `JOSEError` (`ERR_JOSE_GENERIC`), `JWKSTimeout` or `JWKSInvalid`. So an Auth blip became `invalid_token`, and MCP clients may then drop or re-authorise their OAuth connection.

- **Only errors raised while fetching the key set count as an outage** (those three jose codes, and a failed fetch). The answer is 503 with `Retry-After: 5`, `Cache-Control: no-store`, no `WWW-Authenticate`, and `{ "error": "temporarily_unavailable" }`. `Retry-After` is exposed to browsers (CORS).
- **Everything about the token itself stays `invalid_token` (401):** an unknown key id against a healthy set, signature, issuer, audience, expiry, `alg: none`, or HS256. Review-12 found no way for a crafted token to produce a 503 unless the key-set fetch really fails.
- **A warm cache keeps working during an outage:** valid tokens pass, bad ones get 401. Only an unknown `kid` (a possible key rotation) gets 503.
- **Not done:** keeping a stale key set when a refetch fails (jose's cooldown counts from the last successful fetch), and the same treatment for the web's session check, which redirects to sign-in on a key-set outage without clearing cookies. Both are follow-ups.

## D-060 The session is checked only for a real request, never in a prefetch

With `cacheComponents` and `partialPrefetching`, every `<Link>` prefetches its route's App Shell: a prerender at request time in which `cookies()` resolves. `getSessionCheck` read the cookies and then ran in full there, for pages nobody opened. It verified the token, where auth-js's session load reads `Date.now()` and Next logs "encountered the unstable value `Date.now()` while prerendering" (the 4 Dec production logs, on `/`, `/onboarding` and `/timeline`). From the batch deployed on 4 Dec it also ran the `session_is_active` query through the 3-connection pool and registered an `after()` task. On a production build one journey (J2) made 312 database transactions, against 133 once prefetches stopped doing this, with up to about 50 prefetches per journey.

- **The rule.** `getSessionCheck` awaits `connection()` before it reads the token or asks the database (`checkSessionAtRequest` over `requestSessionSteps`; tests hold both the order and that the wait is `connection()` itself). Next's docs give `connection()` this job: the code after it runs only for a real request and is left out of every prerender, at build time or for a prefetch. Prefetched shells stop at the pages' `<Suspense>` fallbacks, as they effectively did before the batch: the old `getViewer` read `new Date()` right after `getClaims` and the prefetch ended there.
- **Why not `io()` or `"use cache: private"`.** `io()` would also keep it out of prerenders, but the session check is about this request's session and must never be answered for anything else. A private cache would put the token check and the session query back into every prefetch.
- **Evidence and limits.** On a production build (`next build && next start`, and a server that gives `after()` a `waitUntil` the way Vercel does) the fix leaves no `Date.now()` errors, no `after()` work in prefetches, and the full suite passes. The 300-second function timeouts were not reproduced locally: a plain production build of the batch passes there too, and with database latency added both the old and the new build slow down alike. Check a preview deployment with the journeys before promoting.
- **Real requests paid twice too** (review-14, same build and stack). Before the fix, a real page load logged the same `Date.now()` error and did its session and data work twice: `/` cost 34 statements in 16 transactions with 2 session queries, against 17, 8 and 1 after. A prefetch's work did not stop with its response either: the 19 prefetches Home makes ran 44 transactions in the background, against none after. J2 on desktop went from 489 transactions and 142 session queries to 75 and 28.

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
- **No separate lock timeout** (review-15). A first version also set `lock_timeout = 5s`. But a reset, an import or a question-group answer holds the owner's rows, the phone's device row among them, for as long as its transaction runs (up to 9.1 s measured). The ingest's device lookup waits on that row outside any try, so at 5 s it was a 500 (5,074 ms in the review's run). The Shortcut does not retry, so the SMS was lost. `runtime-role.test.ts` now asserts no lock timeout, and that a lookup waiting 6 s behind a held lock lands, as `nett_app` (tests otherwise connect as `postgres`, which has no role defaults).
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
- **Unchanged:** hashed build assets and icons are still cache-first, and push still works as before.
- **Tests:** `apps/web/src/sw.test.ts` pins the worker's behaviour. Journey S03 checks in a real browser that a page load is not answered by the worker; it fails on the old worker in both WebKit and Chromium. Journey S04 checks the offline side the same way: offline, the worker answers with the offline page at the page's own address; back online, the next load comes from the network.

**Trade-off:** when the device reports a connection but nett cannot be reached (nett is down, or a captive portal), the browser's own error page shows instead of "You are offline". Keeping "You are offline" for that case would put the worker back in every page load, which is the bug.

**Rollout:** a new worker takes over as soon as it is installed (`skipWaiting`, `clients.claim`), but the browser's own check for one is not enough (review-18, production build, `sw.js` swapped under an installed old worker):

- **WebKit** checks after a page load, and the new worker answered loads from about a second after the deploy.
- **Chromium** holds its check back while the page keeps making requests. With a request every 300 ms (prefetches, soft navigations), the old worker still answered full page loads 20 s after the deploy; it went only after about 1.5 s with no requests.
- **So the registrar asks.** On a device that already has a worker, every page load calls `registration.update()` (`service-worker-registrar.tsx`). The old worker then answered only the first page load after the deploy, in both engines, with or without 20 s of requests.

## D-101 Auth email goes through Resend, in Nett's own templates (prepared, not switched on)

The owner, 4 Dec 2026: "Email: Resend via Supabase custom SMTP, with branded custom templates (Nett name, Deep forest + mint, dark text on mint buttons). This replaces D-036's built-in mailer." Nothing is switched on until Anik relays that nettledger.com is bought and Resend shows the domain verified (D-106).

- **Every email Supabase can send for this project has a template:** sign-in (Supabase "magic link"), first sign-in ("confirm signup"), recovery, invite, email change and reauthentication. Nett has no passwords, invites or email change of its own, but Auth sends recovery to anyone who asks its API, email change and reauthentication to any signed-in user who asks, and invites from the dashboard, so none may fall back to Supabase's default (a `/verify` link that spends its token on any GET). No security notification email is enabled (Supabase's `mailer_notifications_*` all default off); turning on "email changed" is an owner question.
- **What each carries:** the 6-digit code, big, and a button to Nett's own link `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=…` (D-102), with the type `verifyOtp` needs (and `&via=app` when the iPhone app asked, D-103), read from GoTrue v2.199.0's `verifyTokenHash`: `email` for sign-in and first sign-in (it finds either token), `recovery`, `invite`, `email_change`. Reauthentication carries only the code: its token is never verified by a link. The Site URL, not a written domain, so the same file is right before and after the domain moves. The subject starts with the code, so it shows in the notification and iOS offers it as AutoFill.
- **One generator, six files.** `scripts/auth/email-templates.ts` holds the design and a table of words; `bun scripts/auth/write-email-templates.ts` writes `supabase/templates/*.html` (left out of oxfmt: generated). A test fails when a committed file differs, when a template lacks the code or its link, links to `/verify`, loads anything from anywhere, or says "nett" in lower case, and when `config.jsonc`'s subjects drift from the generator's.
- **Design.** The app's Deep forest (D-051, pinned to `tokens.css` by a test), mint button with `#06130C` on it (12.3:1), every text pair at WCAG AA. Email clients keep tables, inline styles and `bgcolor` attributes, so every cell carries its own background both ways: text never lands on a background a client dropped, a client that strips all colour shows its own black on white, and one that inverts (Gmail's dark mode) keeps the contrast. No `<style>`, no images, no web fonts. Always dark, whatever the reader's setting: an owner question (follow the reader's light mode instead?).
- **Locally, the custom-SMTP path runs with no Resend key.** `config.jsonc` turns custom SMTP on and points it at the stack's own mail catcher (Mailpit, `inbucket:1025`), with confirmations on as in production. GoTrue then sends every email through its custom-SMTP code with these templates, subjects and sender. Checked on a local stack (GoTrue v2.199.0, 4 Dec): each of the six emails arrived, from "Nett", with its code and link; `verifyOtp` took each link's hash with its type (first sign-in, sign-in, recovery; an email change's first half confirmed with no session, its second signed in); a used link answered `403 otp_expired`.
- **Not proven without the real key and domain:** that Resend accepts the login and delivers, DKIM and SPF passing, inbox placement, how Gmail, Outlook and Apple Mail render the design, and the hosted project accepting the template keys. The runbook's post-cutover checks cover them.
- **Wording:** the existing templates' lines are kept, with "Nett" capitalised. New lines (button labels, invite, email change, reauthentication) are listed in `docs/email.md` as owner questions, as are the sender and its name.

Supersedes D-017 and D-036's custom-SMTP line once applied. D-046's codes switch (`NETT_EMAIL_CODES=on`) is turned on at the same cutover.

## D-102 /auth/confirm verifies an email link only on a tap

D-046 retired `/auth/confirm` because its GET answered differently for a live token hash (an oracle: the hash is sha224(email + 6-digit code)) and planned its return once templates were editable: "a nett page whose GET reveals nothing about the hash and whose POST verifies it through GoTrue ... then hands the session to the same 'Continue as' step". This is that page.

- **A GET spends nothing and reveals nothing.** The page is static: the same bytes for a live hash, a made-up one or none. A mail scanner's GET, a link preview's HEAD and a router prefetch get the page and leave the token alone. The browser reads the hash from the address, after loading.
- **Only a tap verifies.** Continue calls a server action (`lib/actions/confirm-link.ts`; Next refuses an action whose Origin is not this host). It checks the hash's shape first (56 hex digits, `pkce_` allowed for links the iPhone app asked for), so a guess that cannot be a token never reaches Auth, then calls `verifyOtp` with a client that keeps no session and writes no cookie. Throttling is GoTrue's own; nothing of ours looks a hash up.
- **Then "is this you".** The action hands back the access token and the address Auth verified (not one read from a token unverified, as on `/auth/continue`). The page shows D-046's line and "Continue as <full address>", which posts to the same `/auth/continue/session` swap: the link's session is ended and a fresh one is minted, with every D-046 check (fresh `amr` otp, the same user, never the demo) and the passkey offer. Checked: a token-hash session carries `amr` `otp` for every type. Two taps where `/auth/continue` takes one: the first defeats scanners, the second login CSRF. One tap would need the address in the link (`&email=`), which puts it in logs and scanners: an owner question.
- **Failures** reuse sign-in's words: used, expired or not ours → `link-spent`; Auth unreachable or throttling → `link-unavailable`; a half-done email change says to open the other address's link. A link that is not ours goes to sign-in without a call to Auth. No open redirect: the template link has no `next`, so the swap lands on `/`; any `next` goes through `safeNextPath`.
- **Referrer.** `/auth/confirm` and `/auth/continue` send `Referrer-Policy: same-origin` as a header (and the page's meta), so a live hash never reaches another site in a Referer while this site's posts keep their Origin.
- **Both hosts.** Nothing in it names a host: the action's Origin check, the swap's `siteOrigin` and the cookies follow the request. J18 signs in through it on `localhost` and on `127.0.0.1`.
- **The iPhone app** opens the links it asked for (`via=app`, D-103) and calls `verifyOtp` with the hash and type; every other link stays on this page, which ignores the marker.

## D-103 nettledger.com: one Vercel project serves both domains

The owner, 4 Dec 2026: "Domain: nettledger.com (the owner buys it). App Store name: 'Nett Ledger'. The home-screen name and everything in the product stays 'Nett'."

- **One build, two hosts.** The Vercel project `nett` answers on nett-ledger.vercel.app and nettledger.com with the same deployment. Nothing in the app names its host: links in emails come from the Site URL, redirects and Origin checks from the request. `lib/domains.ts` names the two origins and the passkey RP ID once, for the files and scripts that must.
- **The legacy host keeps serving everything,** never redirected: installed Home Screen apps live on it, and it is the passkey RP ID (D-104).
- **Canonical: the apex** (recommended; an owner question). `www.nettledger.com` redirects to it. Apple fetches `https://<host>/.well-known/apple-app-site-association` for each host the app claims and follows no redirect, and a Vercel domain redirect moves every path, `.well-known` included, so the app claims only hosts that serve directly: the apex and the legacy host.
- **`.well-known` files are JSON, public and never proxied:** the app site association (#29) and `/.well-known/webauthn` (D-104). They name no host, so the one build serves each right on both.
- **Only the app's own links open the app** (owner question 83, from the iOS thread). Claiming every `/auth/confirm` link would send a sign-in started on the website in Safari, on an iPhone with the app, into the app, which refuses a sign-in it did not start. So the templates add `&via=app` when `.RedirectTo` is exactly `nett://auth/callback` (what the app passes; a Go template `if eq`, which Supabase documents), and the association claims `/auth/confirm` only when its query has `token_hash` and `via=app` (Apple: `"?"` may be a dictionary of query item names to patterns, and a URL matches only when every listed part does). A website link has no marker and stays in the browser; the web page ignores the marker. Checked with Go's `html/template` on the committed files. Needs `nett://auth/callback` on the production allow-list (the owner adds it; the cutover's dry run says when it is missing): without it Auth answers with the Site URL and the app's links open in Safari.
- **What the iPhone app needs** (for the iOS thread; this branch does not touch `apps/ios`): associated domains `applinks:nettledger.com`, `applinks:nett-ledger.vercel.app` (links survive a Site URL rollback), `webcredentials:nett-ledger.vercel.app` (the RP ID: passkeys) and `webcredentials:nettledger.com` (only matters if the RP ID ever moves; harmless before); `signInWithOTP(redirectTo: "nett://auth/callback")`, exactly that string, so its links carry `via=app`.

## D-104 Passkeys keep their RP ID; nettledger.com uses them through Related Origin Requests

Every passkey made so far is bound to the RP ID nett-ledger.vercel.app (D-020), and the owner's rule is that the move must lock nobody out. The plan below was written before the cutover, as the owner asked.

**What the parts allow (checked 4 Dec 2026):**

- **Supabase Auth has one RP ID and many origins** (`webauthn_rp_id`, `webauthn_rp_origins`, a comma-separated string in the Management API). Changing the RP ID "makes every existing passkey unusable" (Supabase's docs). The docs ask for origins at or under the RP ID, but GoTrue v2.199.0 does not check that (`WebAuthnConfiguration.Validate` only wants a non-empty list, and a failure only logs); go-webauthn checks that the ceremony's origin is listed and the authenticator signed for sha256(RP ID). So an origin outside the RP ID works on the server. Whether the hosted Management API refuses one is not known until the cutover tries: the PATCH is all or nothing, and `--without-passkey-origins` leaves origins out (D-106).
- **Related Origin Requests** (WebAuthn Level 3): a browser on another origin fetches `https://<RP ID>/.well-known/webauthn` and allows the ceremony only when its origin is listed (at most five registrable-domain labels). Support: Chrome and Edge 128+, Safari 18+ (iOS 18, macOS 15); Firefox has no support (still "considering" in January 2026). A browser without it refuses at once with a SecurityError.
- **The iPhone app** uses the RP ID itself (ASAuthorization's relying party identifier) and needs `webcredentials:<RP ID>` plus the association file on that host, which the legacy host serves (D-103).

**Phases:**

1. **Prep (this branch).** Nothing flips. `/.well-known/webauthn` lists both origins (served on both hosts; read only on the RP ID's). The web app learns the RP ID from `NEXT_PUBLIC_PASSKEY_RP_ID`; unset, every host is its own, as today. The passkey offer after a code or link sign-in already exists (D-046); it is now shown only where this browser can use this address's passkeys.
2. **Cutover (after Anik's word).** Vercel serves nettledger.com and gets `NEXT_PUBLIC_PASSKEY_RP_ID=nett-ledger.vercel.app`; the auth cutover (D-106) adds `https://nettledger.com` to the origins and leaves the RP ID. What each sees:
   - **nett-ledger.vercel.app, any browser, and installed Home Screen apps:** nothing changes. Passkeys work; the email code works. The email's link now opens nettledger.com (a different origin), so in a Home Screen app the code is the way in, as D-046 already says.
   - **nettledger.com in Chrome, Edge or Safari (every iPhone on iOS 18 or later):** existing passkeys work. Passkeys added here are bound to the same RP ID, so they work on both hosts.
   - **nettledger.com in Firefox, or any browser without Related Origin Requests:** a passkey sign-in fails at once and says "This browser can't use your passkey at this address yet. Sign in with an email code instead." No offer to add one; Settings says this browser can't add one here. The legacy host still works in that browser.
   - **The iPhone app:** the email code first; the link opens the app; passkeys under the same RP ID.
3. **Moving the RP ID: not planned.** Only if the legacy host must go (leaving Vercel) or the owner wants passkeys to say nettledger.com. It is a hard cut: Supabase checks one RP ID, so every passkey stops at once, on both hosts. Before it: say so in the app ahead of time, and teach Settings to mark and remove passkeys made before the move (Auth cannot tell them apart; their creation date can). On the day: `webauthn_rp_id` to nettledger.com, `NEXT_PUBLIC_PASSKEY_RP_ID` to match (the well-known file already lists the legacy origin for the other direction; the app already has `webcredentials:nettledger.com`). People sign in with the email code and the existing offer asks them to add a passkey: that offer is the re-enrolment.

**Nobody is locked out** at any phase: the email code needs no passkey, works on every host and browser, and the legacy host is never redirected or switched off.

**Rollback.** The cutover: `scripts/auth/cutover.ts --rollback <before-file> --apply` (or `--keys webauthn_rp_origins,site_url`), and Vercel may keep or drop the new domain: the legacy host never stopped. A later RP ID move: set `webauthn_rp_id` back; passkeys made after the move then stop and the old ones work again.

**Not proven here:** Related Origin Requests end to end. A browser fetches the well-known file over HTTPS from the RP ID's host, which a local stack does not have. Checked locally instead: GoTrue's config takes an origin outside its RP ID (`http://127.0.0.1:3300` beside `localhost`); a browser outside the RP ID that says it cannot use it gets the words above and no offer (J18, with `getClientCapabilities` answering `relatedOrigins: false`, as Firefox would); a passkey sign-in there fails with a SecurityError. The runbook checks it in production with Chrome and Safari after the cutover.

## D-105 Email limits under Resend's free plan

Resend's free plan (read 4 Dec 2026): 100 emails a UTC calendar day, 3,000 a month, sent and received together; past either, Resend refuses and the sign-in email fails. Supabase's limit is `rate_limit_email_sent`, N an hour, project-wide.

- **How GoTrue counts** (v2.199.0 source): in memory, in fixed one-hour windows that start when the process starts (`internal/ratelimit/interval.go`), not on UTC hours; one count per send; and **only while email confirmations are on**: with `mailer_autoconfirm` true it skips the limit altogether (`internal/api/mail.go`). Any auth config change restarts GoTrue and opens a fresh window.
- **The arithmetic** (`worstCaseEmails`, tested): a UTC day touches at most 25 windows, a 31-day month 745, plus one per restart. Allowing one restart a day: N ≤ 100 / 26 and N ≤ 3,000 / 776, so **N = 3**: at most 78 emails a UTC day and 2,328 a month. N = 4 fits only without a restart (100 a day exactly).
- **Email change sends two emails per count** (both addresses, secure email change). The 22 a day left over absorb that many; all-email-change traffic at N = 3 could reach 156, but Nett offers no email change and each needs a signed-in account. Counting it fully would mean N = 1: an owner question if that worst case matters more.
- **Also set by the cutover:** `mailer_autoconfirm` false (so the limit applies at all, and new addresses confirm with their first code) and `smtp_max_frequency` 60 (one email per address a minute). Locally the limit is 1,000, so the journeys that read real mail never hit it; production's comes only from the cutover.
- **Not covered:** Supabase running more than one GoTrue for the project (each would count alone), and received mail (Nett receives none).

## D-106 One reviewed command switches auth to the new domain

`scripts/auth/cutover.ts` is the auth half of the cutover; the owner's half (domain, DNS, Vercel, Resend, the key) is `docs/workflows/domain-cutover.md`.

- **One PATCH** to `/v1/projects/{ref}/config/auth`: Resend SMTP (`smtp.resend.com`, 465, implicit TLS, user `resend`, `RESEND_API_KEY` as password, sender on nettledger.com, name "Nett"), the code settings and every subject and template, the limits (D-105), `mailer_secure_email_change_enabled` true (the email change template promises both addresses confirm), `site_url` https://nettledger.com, both hosts' redirect globs, and both passkey origins.
- **Guards.** It refuses unless the project's RP ID is nett-ledger.vercel.app, and never sends one. Its dry run notes when `nett://auth/callback` is missing from the allow-list (the app's links would lose `via=app`). Lists are only extended, never cut: the owner's `nett://auth/callback` survives. Every key it may send is listed; anything else is refused. Redirect entries end in `**` because GoTrue matches each as a glob against the whole URL, query included (`utilities.IsRedirectURLValid`).
- **Dry run by default:** it reads the config and prints the change, line by line for templates, and never a secret (every secret this run holds is redacted from all output, error bodies included). It runs before the Resend key exists, so the change can be reviewed early. `--apply` needs `--before-file`, outside the repo and new, where it saves the current value of every key a rollback restores; it writes, reads the config back, and fails on any key that reads differently. `--rollback <file>` restores those keys (optionally `--keys`), dry run first. Templates are not rolled back: they work on either host.
- **Never run against production from this branch.** A production dry run needs the Supabase access token, a secret, so it was run only against a stub: the unit tests drive the command against an in-memory Management API, and the CLI itself ran against a local HTTP stub.
- **Do not `supabase config push`.** `config.jsonc` describes the local stack (site URL localhost, SMTP to the mail catcher, RP ID localhost); pushing it would point production at all three. That was already true of the site URL and RP ID; it is noted in ARCHITECTURE §12.
