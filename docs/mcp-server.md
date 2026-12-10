# The MCP server on mcp.nettsavings.com

`apps/mcp` serves Nett's MCP tools from `https://mcp.nettsavings.com/mcp`, built with xmcp 1.15.0 (owner decision, 10 Dec 2026). That is Nett's MCP address: once the new host passes the same tests as the Supabase function `mcp`, it is the only address Nett shows, and the function is retired. Decisions and reasons: D-156, D-157, D-167 to D-170.

## 1. How it is built

xmcp provides the app: its HTTP server (Express), the answer to CORS preflight requests, the middleware slot and the Vercel build. Every MCP request goes to `createNettMcpHandler`, the same Web-standard handler the Supabase function serves, mounted in xmcp's middleware. This is the fallback D-156 names, in effect since the spike (D-167): xmcp's own MCP server cannot hand a raw `tools/call` to `callTool`.

| Stays in `packages/mcp`, unchanged                                                 | In `apps/mcp`                                                                                                          |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Tool names, scopes, input schemas (`schemas.ts`), what each tool does (`tools.ts`) | `xmcp.config.ts`: endpoint `/mcp`, body ceiling, CORS, no tools, prompts, resources, skills or events of xmcp's own    |
| The audited call path (`call.ts`), token checks (`auth.ts`)                        | `src/middleware.ts`: validates the environment at cold start and mounts the handler built from it                      |
| The protocol handling, the envelope and preview limit, the metadata (`server.ts`)  | `src/mount.ts`: Node's request to a Web `Request` and back, and the requests Express refused before Nett saw them (§2) |
|                                                                                    | `src/env.ts`, `src/handler.ts`: the environment, and the handler's options built from it (§5)                          |

No tool logic, input rule, audit write or protocol handling is copied: `apps/mcp` imports `createNettMcpHandler` and the CORS headers from `packages/mcp`. There are no tool files.

**What answers where.** xmcp answers `GET /` with a one-line page that loads nothing (`template.homePage`: "Nett MCP server, see https://nettsavings.com/mcp"; the wording waits for the owner), `GET /health`, its server card at `GET /mcp/server-card` and `GET /.well-known/mcp/server-card.json` (name, version, description, the endpoint's URL; nothing about a person), and preflight requests. Those answers carry Express's `X-Powered-By: Express`: xmcp creates the Express app and offers no way to turn it off; the mount drops it from Nett's own answers. The mount answers `/mcp`, every path under it, `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`. Every other path is a `404` in JSON, so xmcp's own MCP route, which takes any capitalisation of `/mcp`, is never reached. On Vercel, xmcp's build also routes `/auth/assets/*` and `/auth/` pages to static files it does not write, so those paths get Vercel's own `404` before the function runs.

**Why not xmcp's tools (D-167).** Read from xmcp's source at tag `xmcp@1.15.0` and checked against a built app:

- xmcp registers each tool with the MCP SDK's `McpServer`, which checks the input against the tool's schema before the tool's handler runs, and answers an unknown tool itself (JSON-RPC `-32602`). xmcp's MCP middleware (`export const mcp`) wraps the handler, inside that check ("Tool middleware stays inside SDK input/output validation"). So invalid input and unknown tools never reach `callTool`: no audit row, another error text, and a read token sending invalid input to a write tool would get the input error instead of `permission_denied`.
- `export const authorize` runs before the check, but only for registered tools, and can only allow or deny.
- Both protocol eras work in xmcp (it uses the same SDK `createMcpHandler` with the stateless fallback), and xmcp bundles `@nett/mcp` and `@nett/server` with their `.ts` imports under bun's isolated install. Neither was the problem.

## 2. Behaviour that must not change

Every point is checked by the parity suite (§4) against both hosts:

- **Every `tools/call` takes `callTool`'s path**, including unknown tools, scope denials and invalid input, with the same `Error (<code>): …` text, structured error and audit row. The one exception is today's too: `preview_bank_feed` writes no audit row by design (ARCHITECTURE.md §9), so its invalid input and its 96 KiB refusal stay unaudited on both hosts.
- `tools/list`: the same names, titles, descriptions, JSON input schemas and annotations (`listedTools()`).
- **Auth answers:** `401` with `WWW-Authenticate: Bearer resource_metadata="…"` (plus `error`, `error_description` when a token was presented), and `503` with `Retry-After` and no challenge when the key set or the session check cannot answer. Both come from `packages/mcp` (`unauthorized`, `unavailable`).
- **Limits:** `preview_bank_feed` only within 96 KiB; usage recorded the same way for preview-only requests. The request ceiling is the host's (below).
- **CORS:** the same allowed and exposed headers, preflight included. `www-authenticate` and `retry-after` are exposed, so browser clients can read the challenge.
- **Both protocol eras:** the 2026-07-28 revision natively and 2025 clients through the stateless fallback.

**What Express changes, and how the mount answers it.** xmcp's server parses a JSON body before any middleware runs (Express's JSON parser, strict: an object or an array). So:

- A parsed body reaches the handler **re-serialised**, which can differ from the bytes sent: no client whitespace, numbers in JavaScript's form (`1e400` becomes `null`), and an empty body sent in chunks with no length reads as `{}` (a declared empty body stays empty and gets today's parse error). The preview limit counts that JSON (D-168): a preview padded past 96 KiB with whitespace, within it as JSON, is refused by the function and accepted here. The parity suite has one case for exactly this, with each host's answer. Any other body (not JSON by its `Content-Type`) reaches the handler as the client sent it.
- A body Express refuses reaches the handler as if Express had not been there (D-169). Text that is not JSON (or JSON that is not an object or an array) goes on as the text itself, which Express keeps: the challenge without a token, the protocol's parse error with one. A body over the ceiling goes on as a request declaring its length (with an empty body), which the handler refuses by that length after the token, as it always has: the challenge without a token, `503` when the token cannot be checked, the SDK's `413` with one, and the token's use not recorded. Whether the client declared the length or streamed the body makes no difference, and a `GET` that carried a body is answered as a `GET`.
- Express inflates a body sent with `Content-Encoding: gzip`, `deflate`, `br` or `zstd` (the ceiling counts the inflated bytes); the function did not, so such a request works here and failed there. A body with an encoding or charset Express cannot read gets a `415` in JSON with the CORS headers.
- **Every body is read before the token is checked.** Express reads and parses the whole body, up to the ceiling, on every path before the mount runs; the function never reads a body without a token. Measured on the built app: six concurrent 8 MiB POSTs with no token took the process from about 103 MB to about 1.1 GB. This is decided before go-live (§6), not built now: either a Vercel Firewall rate limit on every POST to the host, with or without `Authorization` (a rule keyed on a missing header is skipped by sending `Authorization: Bearer junk`, and Express still reads that body first; a limit, not a block: a client needs the `401` to find the OAuth server), or serving the handler as a plain function with nothing in front of it, the owner's open question (D-167, D-169).
- **Nothing a client sends reaches the log.** The mount answers every error itself, its own included; Express's own error page, which prints the error with the body it kept, is never reached. The one line it may write names the error, never its message. A test runs the production build in a process of its own and checks its output holds no body and no token (§4).

**The request ceiling (Vercel), D-170.** Vercel Functions accept request bodies up to 4.5 MB on the Hobby plan; 20 MiB (a public beta) needs the Pro plan, fluid compute, 4 GB function memory and `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`. So:

| When             | New host takes           | Files (base64 inside the request) | Above it                                                         |
| ---------------- | ------------------------ | --------------------------------- | ---------------------------------------------------------------- |
| On Hobby         | up to 4.5 MB per request | up to about 3.3 MB                | Vercel's own `413`, before Nett                                  |
| From Pro (D-177) | up to 8 MiB, as today    | up to about 6 MB                  | Today's answers: `401` without a token, the SDK's `413` with one |

Until Pro, Vercel's own `413` is accepted: it comes before the function runs, so no Nett text can explain it, and with no MCP users before the subscription goes on sale nobody meets it. From Pro the app's ceiling is `packages/mcp`'s `MAX_REQUEST_BYTES` (8 MiB, `xmcp.config.ts`'s `bodySizeLimit`; a unit test keeps them equal), and the SDK's `413` names that limit in bytes. The parity suite's size cases run against each host's own ceiling. Responses are capped at 4.5 MB unless streamed; no tool answers anywhere near that.

## 3. Auth on the new host

- **Resource:** `https://mcp.nettsavings.com/mcp`.
- **Metadata (RFC 9728), one document at three paths:** `/.well-known/oauth-protected-resource/mcp` (the RFC's form for a resource with a path), `/.well-known/oauth-protected-resource` (the root), and `/mcp/.well-known/oauth-protected-resource` (the form `packages/mcp`'s `metadataUrl()` names in every `401` today, so the challenge and the parity suite stay unchanged). `createNettMcpHandler` serves all three. `authorization_servers` stays `https://qvyiwmqswyertmqhqugc.supabase.co/auth/v1`.
- **Tokens:** unchanged. Personal access tokens (`nett_pat_…`) and Supabase OAuth access tokens with a `client_id`, then the live-session check (D-118) and the person's grant for that client. A plain sign-in token without `client_id` is still refused.
- **Consent page:** Supabase Auth sends people to `/oauth/consent` on its Site URL, which becomes `https://app.nettsavings.com` at the domain cutover. Nothing on the MCP host signs anyone in.

## 4. Proving parity

- **One suite, two hosts.** `packages/mcp/test/parity/` holds the HTTP tests (metadata, CORS, PAT and OAuth tokens, sessions and the key set, the call path for every case in `test/cases.ts` with its audit rows, the J10 and J8 journeys, and the edges of a request). Each sub-suite takes a host: its resource URL, metadata paths, handler factory, request ceiling and what its preview limit counts. Only those may differ, and each difference is a case of its own.
- **The Supabase function:** `packages/mcp/test/db/parity-*.test.ts` run the suite against `createNettMcpHandler`.
- **`apps/mcp`:** `apps/mcp/test/db/parity-*.test.ts` run it against the app's xmcp build. `apps/mcp/test/app` is built by xmcp for Vercel, as the app is, with the app's own `xmcp.config.ts` and `src/mount.ts`; only where its handler comes from differs: each test's `createNettMcpHandler` (its key set, pool and use-cases), registered in the test process and named by a header the suite's requests carry. The function is loaded in the test process and served on an ephemeral port, so every request goes through xmcp's Express server and the mount.
- **The production build:** `apps/mcp/test/db/production.test.ts` runs the app's own build (its handler from the environment) in a process of its own against the test database: the metadata, the smoke run below, the `404`s, a streamed upload over the ceiling, and that its output holds no request body and no token.
- Vitest builds both apps before the `apps/mcp` DB tests (`apps/mcp/test/build-apps.ts`), so CI tests what deploys.
- The new host goes live only after that suite is green in CI for both, and a smoke run against the deployed `mcp` project matches the old function: a read tool with a read token, a write tool refused for that token, a bad token, a body that is not JSON (the challenge without a token, the parse error with one), and a preflight request (xmcp answers it, and this is the only check of that answer under Vercel's own launcher).

## 5. Runtime and deploys

| Setting      | Value                                                                                                                                                                                               |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database     | `NETT_DB_URL`: the `nett_app` role through Supavisor's transaction pooler (port 6543), `prepare: false`, at most 2 connections per instance                                                         |
| Auth         | `SUPABASE_URL` (issuer and key set); `NETT_PUBLIC_SUPABASE_URL` only where the public URL differs (a local stack)                                                                                   |
| Files        | `SUPABASE_SECRET_KEY` for the statement and receipt uploads, as the function has; unset, there is no storage                                                                                        |
| Links        | `NETT_APP_URL` = `https://app.nettsavings.com`                                                                                                                                                      |
| Model        | `OPENAI_API_KEY`, optional, as today                                                                                                                                                                |
| Subscription | `NETT_BILLING_ENFORCE`: `on` makes every tool call need a subscription and pauses the AI without one (docs/billing.md §4); anything else leaves both off, as on the function                        |
| Resource URL | `NETT_MCP_URL` = `https://mcp.nettsavings.com/mcp`                                                                                                                                                  |
| Telemetry    | `XMCP_TELEMETRY_DISABLED=true`: the app's `build` script sets it (xmcp reports builds otherwise), and so does the test setup                                                                        |
| Region       | `bom1`, next to the database: a project setting (Settings → Functions → Function Regions), checked with the `x-vercel-id` header                                                                    |
| Runtime      | Node.js 26 with Vercel's request helpers: xmcp 1.15 writes `nodejs26.x` and `shouldAddHelpers: true` into the function's `.vc-config.json`, so the project's Node.js version setting does not apply |

- Env is read in one module (`apps/mcp/src/env.ts`) and validated when xmcp loads the middleware at cold start: a missing or invalid variable fails the instance with a message that names it, never its value. `NETT_DB_URL` must log in as `nett_app` (or any role on a local stack); `NETT_MCP_URL` must be `/mcp` on its host, over https (http only on a local stack).
- **No `.env`.** xmcp's runtime and compiler load a `.env` from their working directory when they start (dotenv). The Vercel function's directory holds none, so the deployed app reads only the project's environment. The app's `dev` and `build` scripts, the tests and their builds point dotenv at nothing (`DOTENV_CONFIG_PATH=/dev/null`), so xmcp loads no `.env` anywhere, and the tests hand the production build an explicit environment. Bun still loads a `.env` from the folder `bun run` starts in, as it does for every app: run the app's scripts from `apps/mcp`.
- **postgres.js** 4.2.0 (the repo's pin) carries the v4 rewrite that closed porsager/postgres#1189: a `BEGIN` reserves its connection, so a transaction is safe on the transaction pooler. Prepared statements stay off (`createDb`).
- **The Vercel project `mcp`:** Root Directory `apps/mcp`; `apps/mcp/vercel.json` sets the framework (xmcp: one function for every path), installs with the repo's bun (`bunx bun@1.4.5 install --frozen-lockfile`), builds with the app's `build` script (`xmcp build --vercel`, which CI's `build` job runs too) and sets the Ignored Build Step `node ../../scripts/vercel/should-build-cli.ts mcp` (D-157; that script arrives with the website's pull request, #134, and until it is on `main` the step fails and Vercel builds every push). `regions` is in `vercel.json` as well, but a prebuilt function may not read it: the project setting decides.
- **Deploys go through the release gate,** like the web app. Pushes to `main` build the `mcp` project, but production domains are not assigned automatically (a project setting of its production environment, set by whoever sets up the project): a deployment reaches `mcp.nettsavings.com` only when it is promoted after the gate.

## 6. Going live

Parity is a gate for the build, not a decision for anyone. One decision does come first:

0. **Bodies read before the token (§2, D-169):** before the host takes traffic, either a Vercel Firewall rate limit on every POST, with or without `Authorization`, is in place (any token, junk included, gets its body read first; a rate limit, not a block, so clients still get the `401` that names the OAuth server), or the owner has chosen to serve the handler as a plain function. Neither is built yet.
1. The parity suite (§4) is green in CI against both hosts.
2. The deployment passes the smoke run in §4 and is promoted to `mcp.nettsavings.com` through the release gate.
3. In the same release, Settings › Agents, the website's MCP guide and every other place Nett names an MCP address show `https://mcp.nettsavings.com/mcp` only.
4. The Supabase function `mcp` is retired in the next release: it leaves the deploy list and is deleted from the project. There are no active users to give notice to. It never redirects, because MCP clients do not reliably follow a redirect on POST.
