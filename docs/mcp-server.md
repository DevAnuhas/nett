# The MCP server on mcp.nettsavings.com

`apps/mcp` serves Nett's MCP tools from `https://mcp.nettsavings.com/mcp`, built with xmcp (owner decision, 10 Dec 2026). That is Nett's MCP address: once the new host passes the same tests as the Supabase function `mcp`, it is the only address Nett shows, and the function is retired. Decisions and reasons: D-156, D-157.

## 1. What moves and what does not

| Stays in `packages/mcp`, unchanged                                     | New in `apps/mcp`                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------- |
| Tool names, scopes, input schemas (`schemas.ts`)                       | One file per tool in `src/tools/`, three lines each     |
| What each tool does (`tools.ts`), its text (`descriptions.ts`)         | `src/middleware.ts`: bearer check and RFC 9728 metadata |
| The audited call path (`call.ts`): scope denial, invalid input, audit  | `xmcp.config.ts`: endpoint, body limit, CORS            |
| Token checks (`auth.ts`): personal access tokens, OAuth, session check | The Vercel project `mcp`, region `bom1`                 |

No tool logic, input rule or audit write is copied or rewritten. A tool file only names its tool, in a few lines:

```ts
// apps/mcp/src/tools/get_balances.ts
import { nettTool } from '../nett-tool.ts';
const tool = nettTool('get_balances');
export const { schema, metadata } = tool;
export default tool.handler;
```

`nettTool(name)` takes the schema from `inputSchemas`, the title, description and annotations from what `listedTools()` publishes today, and a handler that passes the **raw** arguments to `callTool`. A test fails when `src/tools/` and `TOOL_NAMES` differ by one name.

## 2. Behaviour that must not change

Every point is checked by the parity suite (§4) against both hosts:

- **Every `tools/call` takes `callTool`'s path**, including unknown tools, scope denials and invalid input, with the same `Error (<code>): …` text, structured error and audit row. The one exception is today's too: `preview_bank_feed` writes no audit row by design (ARCHITECTURE.md §9), so its invalid input and its 96 KiB refusal stay unaudited on both hosts. If xmcp validates input before the handler runs, `apps/mcp` must intercept `tools/call` before that validation (xmcp's MCP middleware) and hand the raw arguments to `callTool`.
- `tools/list`: the same names, titles, descriptions, JSON input schemas and annotations.
- **Auth answers:** `401` with `WWW-Authenticate: Bearer resource_metadata="…"` (plus `error`, `error_description` when a token was presented), and `503` with `Retry-After` and no challenge when the key set or the session check cannot answer. Both come from `packages/mcp` (`unauthorized`, `unavailable`).
- **Limits:** `preview_bank_feed` only within 96 KiB; usage recorded the same way for preview-only requests. The request ceiling is the host's (below).
- **CORS:** the same allowed and exposed headers. `www-authenticate` and `retry-after` are exposed, so browser clients can read the challenge.
- **Both protocol eras:** the 2026-07-28 revision natively and 2025 clients through the stateless fallback, as `createNettMcpHandler` does today.

**Nothing is copied.** The envelope classification, the preview limit, the read-only usage lookup and the protocol handling live in `createNettMcpHandler`, not in `callTool`. `apps/mcp` uses them through additive exports from `packages/mcp`, never a copy. If xmcp cannot hand raw `tools/call` requests to `callTool`, or cannot serve both protocol eras, the fallback is to mount `createNettMcpHandler` itself as the `/mcp` route of the xmcp app (xmcp then provides the app, its middleware and the Vercel build). The fallback is decided: it applies as soon as the spike shows xmcp cannot do either, before any tool logic is written twice.

**The request ceiling (Vercel).** Vercel Functions accept request bodies up to 4.5 MB on the Hobby plan; 20 MiB (a public beta) needs the Pro plan, fluid compute, 4 GB function memory and `VERCEL_SUPPORT_LARGE_REQUEST_BODY=1`. So:

| When             | New host takes           | Files (base64 inside the request) |
| ---------------- | ------------------------ | --------------------------------- |
| On Hobby         | up to 4.5 MB per request | up to about 3.3 MB                |
| From Pro (D-177) | up to 8 MiB, as today    | up to about 6 MB                  |

Above the ceiling the answer is `413` with a message an agent can act on (send a smaller file, or a CSV export instead of a PDF). The parity suite runs the size cases against each host's own ceiling. Responses are capped at 4.5 MB unless streamed; no tool answers anywhere near that.

## 3. Auth on the new host

- **Resource:** `https://mcp.nettsavings.com/mcp`.
- **Metadata (RFC 9728), one document at three paths:** `/.well-known/oauth-protected-resource/mcp` (the RFC's form for a resource with a path), `/.well-known/oauth-protected-resource` (the root), and `/mcp/.well-known/oauth-protected-resource` (the form `packages/mcp`'s `metadataUrl()` names in every `401` today, so the challenge and the parity suite stay unchanged). `authorization_servers` stays `https://qvyiwmqswyertmqhqugc.supabase.co/auth/v1`.
- **Tokens:** unchanged. Personal access tokens (`nett_pat_…`) and Supabase OAuth access tokens with a `client_id`, then the live-session check (D-118) and the person's grant for that client. A plain sign-in token without `client_id` is still refused.
- **Consent page:** Supabase Auth sends people to `/oauth/consent` on its Site URL, which becomes `https://app.nettsavings.com` at the domain cutover. Nothing on the MCP host signs anyone in.

## 4. Proving parity

- The HTTP tests in `packages/mcp/test/db/` move into one suite that takes a handler factory. It runs once against `createNettMcpHandler` (today's function) and once against the built `apps/mcp` app, with the same database, users, tokens, cases (`test/cases.ts`) and expected audit rows. Only the request ceiling is per host.
- The new host goes live only after that suite is green in CI for both, and a smoke run against the deployed `mcp` project (a read tool with a read token, a write tool refused for that token, a bad token) matches the old function.

## 5. Runtime and deploys

| Setting      | Value                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Database     | `NETT_DB_URL`: the `nett_app` role through Supavisor's transaction pooler (port 6543), `prepare: false`, at most 2 connections per instance |
| Auth         | `SUPABASE_URL` (issuer and key set)                                                                                                         |
| Files        | `SUPABASE_SECRET_KEY` for the statement and receipt uploads, as the function has                                                            |
| Links        | `NETT_APP_URL` = `https://app.nettsavings.com`                                                                                              |
| Model        | `OPENAI_API_KEY`, optional, as today                                                                                                        |
| Resource URL | `NETT_MCP_URL` = `https://mcp.nettsavings.com/mcp`                                                                                          |
| Telemetry    | `XMCP_TELEMETRY_DISABLED=true`                                                                                                              |
| Region       | `bom1`, next to the database (set on the project, checked with the `x-vercel-id` header)                                                    |

- Env is read in one module (`apps/mcp/src/env.ts`) and validated at start, like the other runtimes.
- **Deploys go through the release gate,** like the web app. Pushes to `main` build the `mcp` project, but production domains are not assigned automatically: a deployment reaches `mcp.nettsavings.com` only when it is promoted after the gate.

## 6. Going live

Parity is a gate for the build, not a decision for anyone:

1. The parity suite (§4) is green in CI against both hosts.
2. The deployment passes the smoke run in §4 and is promoted to `mcp.nettsavings.com` through the release gate.
3. In the same release, Settings › Agents, the website's MCP guide and every other place Nett names an MCP address show `https://mcp.nettsavings.com/mcp` only.
4. The Supabase function `mcp` is retired in the next release: it leaves the deploy list and is deleted from the project. There are no active users to give notice to. It never redirects, because MCP clients do not reliably follow a redirect on POST.
