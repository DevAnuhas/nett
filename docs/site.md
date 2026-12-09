# The website on nettsavings.com

`apps/site` is the public website: Home, how to get Nett, the blog, the MCP guide and tool reference, the legal drafts and Help. It is a Next.js app of its own, deployed as the Vercel project `site` ([domains.md](domains.md)). Decisions and reasons: D-150, D-159 to D-162. The page-by-page design is `docs/design/website.md` once the design branch lands.

## What it is not

- **No sign-in, no session, no cookie.** Signing in happens in the web app; the website only links to it.
- **No key and no data.** It reads no secret from its environment. Its news form posts straight to the `news` Edge Function ([email.md](email.md#the-news-functions-public-endpoints)).
- **No analytics, no trackers, no third-party script.** Its Content-Security-Policy names one other origin, and only as somewhere a form may post.
- **No price, plan or trial**, except the Terms draft, which describes the subscription without a price.

Tests hold each of these: `src/env.test.ts`, `src/lib/security/headers.test.ts` and `src/lib/guards/site-rules.test.ts`.

## What is where

| Path                                    | Holds                                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| `apps/site/src/app/`                    | One folder per page, plus `robots.ts`, `sitemap.ts`, `icon.svg`, the 404 and the error pages |
| `apps/site/src/components/`             | Components, one per file, each with its CSS module                                           |
| `apps/site/src/lib/site.ts`             | Every address the website points at, and the App Store setting                               |
| `apps/site/src/lib/news/contract.ts`    | The news form's contract with the `news` function                                            |
| `apps/site/src/lib/security/headers.ts` | The security headers and the Content-Security-Policy                                         |
| `apps/site/src/proxy.ts`                | Gives each page response its policy, with a nonce made for that request                      |
| `apps/site/src/env.ts`                  | The only module that reads the environment. It reads `NODE_ENV` and nothing else             |
| `apps/site/src/styles/tokens.css`       | Generated from `@nett/tokens`. Never edited by hand                                          |
| `apps/site/content/blog/*.mdx`          | Blog posts                                                                                   |
| `apps/site/content/mcp-tools.json`      | Generated from `packages/mcp`. Never edited by hand                                          |
| `apps/site/public/institutions/`        | Bank and wallet logos, copied from the web app's stored copies                               |
| `apps/site/public/illustrations/`       | Licensed illustration, listed below                                                          |
| `apps/site/public/badges/`              | Apple's App Store badge, unchanged                                                           |
| `packages/tokens/`                      | `@nett/tokens`: the design system's values as typed data, and the CSS generator              |
| `scripts/site/`                         | The generators, and the screenshot and hygiene script                                        |
| `scripts/vercel/should-build.ts`        | Vercel's Ignored Build Step for every project (D-157)                                        |

## Pages

| Address                                | What it is                                                                                     |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/`                                    | Home: the hero on the slab with the phone, then the sections of the page specification         |
| `/download`                            | Where the iPhone app stands, the browser, what the iPhone app adds, and Android                |
| `/blog`, `/blog/[slug]`                | The blog and its posts. `/blog/feed.xml` is an Atom feed of published posts                    |
| `/mcp`                                 | "For AI agents": the address, the two ways to connect, access, the tools, how to stop an agent |
| `/mcp/tools`, `/mcp/tools.json`        | The tool reference for agents, as a page and as data                                           |
| `/privacy`, `/terms`, `/support`       | Drafts, marked as drafts on the slab and in a notice that opens each page                      |
| `/news/confirm`                        | Where a confirmation email's link lands: one button, and nothing about the token               |
| `/news/check-your-email` and four more | The pages the `news` function sends a reader back to                                           |
| anything else                          | "Nothing here", on the same slab and sheet                                                     |

## The settings that change what the website says

Each is one constant, so a change is one reviewed line.

| Constant                                 | In                     | Today                             | What it does                                                                                                    |
| ---------------------------------------- | ---------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `APP_STORE_URL`                          | `lib/site.ts`          | `null`                            | While `null`, the website says the app is coming and shows no badge. Set to the listing, every page links to it |
| `MCP_URL`                                | `lib/site.ts`          | `https://mcp.nettsavings.com/mcp` | The only MCP address the website shows                                                                          |
| `APP_URL`                                | `lib/site.ts`          | `https://app.nettsavings.com`     | Where "Sign in" and "Use it in your browser" go                                                                 |
| `IOS_MINIMUM`                            | `lib/site.ts`          | `26`                              | The oldest iOS the app runs on. A test holds it to `apps/ios/Config/Base.xcconfig`                              |
| `NEWS_SUBSCRIBE_URL`, `NEWS_CONFIRM_URL` | `lib/news/contract.ts` | The `news` function               | Where the footer form and the confirmation button post                                                          |
| `NEWS_SIGNUP_OPEN`                       | `lib/news/contract.ts` | `true`                            | `false` replaces the form with "News by email is not open yet"                                                  |
| `NEWS_CONSENT`                           | `lib/news/contract.ts` | `footer-2026-12-10`               | The words a person agrees to, and their version. Change the version whenever the words change                   |

`APP_STORE_URL` must be an `https://apps.apple.com/<country>/app/<name>/id<number>` address; anything else fails the site's tests, and (as every page renders per request) the pages that read it. Set it only once the listing is live.

`NEWS_SIGNUP_OPEN` must be `false` on a website that goes live before the `news` function does.

## The news signup

The website renders two forms and keeps nothing.

1. **The footer form** posts `email`, `source=footer` and `consent_version` to `NEWS_SUBSCRIBE_URL` as a plain form. Nothing is ticked for anyone: the consent is the line beside the button.
2. The function answers with a redirect to `/news/check-your-email`, `/news/try-tomorrow` or `/news/form-error`. The first is the same for a new and an already-subscribed address.
3. **`/news/confirm?t=…`** shows one button. The page is the same for every token and checks none; it only puts the token in the button's form.
4. The button posts `t` to `NEWS_CONFIRM_URL`, which answers with a redirect to `/news/confirmed` or `/news/link-expired`.

Both forms work without JavaScript. The website does not use the function's JSON answers: a plain form needs no permission to call another origin from a script, so the policy has none to give.

## Security headers and rendering

- Every page response carries a Content-Security-Policy with a nonce made for that request. Scripts run only from the website's own origin, or inline with the nonce. There is no `'unsafe-inline'` and no `'strict-dynamic'`.
- Styles come from the website's own stylesheets only, so **no element may carry a `style` attribute**, and `next/image` is not used (it writes one). A guard test fails on either.
- Because a nonce cannot be baked into a page built ahead of time, **every page is rendered per request** (D-159). Links are never prefetched, so a page view renders one page.
- HSTS for two years with subdomains, no `preload`. `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
- `www.nettsavings.com` answers `308` to the apex, same path (`next.config.ts`).

## Adding content

### A blog post

1. Add `apps/site/content/blog/<address>.mdx`. The file name is the post's address: lowercase words joined by single hyphens.
2. Start it with the frontmatter. `title`, `date` (YYYY-MM-DD) and `summary` are required; `author` and `draft` are optional.
3. Keep `draft: true` until the post is approved. A draft is listed and rendered only under `next dev`: not in a production build, not on a preview, not in the feed, not in the sitemap, not at its own address.
4. Anything the frontmatter does not understand is an error naming the file and the line, and fails `bun run test`.

Until a post is published, nothing on the website links to the blog. The first published post brings the "Blog" link, the feed entry and the sitemap lines with it. `content/blog/example-draft.mdx` is an example, a draft, and what the tests read.

### Legal text

The three pages are the source from now on; the web app's own copies are redirected at the domain cutover. Edit the components in `src/components/legal/`. Every gap for the owner or counsel is a `<Placeholder>` in capitals, and `legal-pages.test.tsx` fails on an invented detail, a price or a phone number.

What the website says about AI comes word for word from `packages/core/src/ai-disclosure.ts`. New wording about AI goes there first, once approved, and nowhere else.

### Illustration

Illustration is made by people and licensed for commercial use, never drawn in-house and never generated by an AI. A file ships only when it is listed in `src/lib/illustrations.ts` and in this table; a test holds both to the bytes in `public/illustrations/`.

| File                       | Object | Used for                 | Maker                | Source                                                                                    | Licence                                                                              | Licence read                                                                                |
| -------------------------- | ------ | ------------------------ | -------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `locker-dynamic-color.png` | Safe   | What Nett keeps, on Home | 3dicons, Vijay Verma | https://3dicons.sgp1.cdn.digitaloceanspaces.com/v1/dynamic/color/locker-dynamic-color.png | CC0 1.0: public-domain dedication; commercial use, no credit needed, changes allowed | https://github.com/realvjy/3dicons/blob/develop/LICENSE and https://3dicons.co, 10 Dec 2026 |

The file is used exactly as its maker made it. The cash and money-bag objects are never used: they carry a dollar sign.

### Bank logos

The website shows a logo for every bank and wallet in the catalog that has one, on the shared mark tile. The files are copies of the web app's stored logos ([brand-sources.md](brand-sources.md)), never hotlinked. Wherever they appear, so does the line that Nett is independent of every bank.

```sh
bun scripts/site/sync-institution-logos.ts
```

Run it when the catalog gains a logo. A test fails when a copy is missing, extra or no longer the same bytes.

### Apple's badge

`public/badges/download-on-the-app-store.svg` is Apple's artwork, downloaded from Apple's marketing tools on 10 Dec 2026 and never altered; a test pins its bytes. Its use follows Apple's App Store marketing guidelines. It is shown only once `APP_STORE_URL` is set.

## Generated files

Three files are generated and committed. Each has a test that regenerates it and fails on any difference, so none can drift from its source.

| File                               | From                            | Regenerate with                              |
| ---------------------------------- | ------------------------------- | -------------------------------------------- |
| `apps/site/src/styles/tokens.css`  | `packages/tokens`               | `bun scripts/site/gen-tokens-css.ts`         |
| `apps/site/content/mcp-tools.json` | `packages/mcp`                  | `bun scripts/site/gen-mcp-tools.ts`          |
| `apps/site/public/institutions/*`  | `apps/web/public/institutions/` | `bun scripts/site/sync-institution-logos.ts` |

The tool reference is exactly what the server publishes in `tools/list`, plus each tool's scope and the server's instructions. A tool added to, changed in or removed from `packages/mcp` fails `bun run test` until the reference is regenerated.

The lists of banks on Home are not generated files: they are read from the catalog and the parser registry when the page renders.

## Deploys

- `apps/site/vercel.json` installs with the repo's bun (`bunx bun@1.4.5 install --frozen-lockfile`), runs functions in `bom1`, and sets the Ignored Build Step.
- `node ../../scripts/vercel/should-build-cli.ts site` exits 0 to skip and 1 to build (the entry always runs the check, whatever the Node version's support for `import.meta.main`). It builds when a push touched `apps/site`, a workspace package the site depends on (`packages/core`, `packages/tokens`), `bun.lock`, the root `package.json`, `tsconfig.base.json` or the script itself. With nothing to compare, or on any error, it builds.
- The site needs no environment variable.
- **The domain cutover, in this order** (docs/domains.md), because the site's Sign in, "Use it in your browser" and MCP links point at hosts that must answer first:
  1. `app.nettsavings.com` attached to the web app's project and live; `mcp.nettsavings.com` live (docs/mcp-server.md §6). Until both answer, the site is not given the apex.
  2. On the web app's project, remove the apex and `www` and the setting that redirects the apex to `www` today; otherwise it fights the site's own `www`-to-apex redirect and loops.
  3. Attach `nettsavings.com` (primary) and `www.nettsavings.com` to the `site` project with no redirect set in Vercel: `next.config.ts` redirects `www` to the apex, once, in one place.
  4. Probe: the apex answers 200, `www` 308 to the apex, `/privacy` and `/support` 200, the Sign in link reaches the web app.
- **`NEWS_SIGNUP_OPEN` stays `false`** until the `news` function answers in production; the pull request that adds the function turns it on (the function needs `verify_jwt: false`, because a plain HTML form sends no token).

## Checks

```sh
bun run fmt:check && bun run typecheck && bun run lint && bun run test
bun --filter site build
```

Screenshots of every page at 390 and 1440 px, light and dark, with the checks a picture cannot show (one h1, alt text, no sideways scroll, nothing refused by the policy, no request to another origin, Outfit's digits all one width):

```sh
cd apps/site && bunx next start -p 4317 &
node scripts/site/screens.ts --base http://localhost:4317 --out <a folder outside the repo>
```

## Copy

All marketing copy, headlines and blog text are **proposed: owner to confirm**. That covers Home, the download page, the MCP guide, the news pages, the 404 and error pages, the consent line beside the news form, and the example post. The legal pages are drafts pending a lawyer's review.

Where a sentence comes from the page specification it is used as written there. Each claim has a source in the repository: the bank lists, the tool counts and the iOS version are read from code, and the rest is held by tests to the privacy draft and the approved AI disclosure.

## Where this differs from the page specification

`docs/design/website.md` and the launch contracts disagree in places. The website follows the contracts, and each difference is listed here so it can be turned the other way.

| The page specification says                                                            | The website does                                                                                     | Why                                                                                 |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| No sign-up forms or newsletters                                                        | The footer has the news signup                                                                       | D-176 puts the footer signup on the website                                         |
| Pages are built ahead of time                                                          | Every page is rendered per request                                                                   | A policy without `'unsafe-inline'` needs a nonce per request (D-159)                |
| The hero's picture is a real capture of the app                                        | The phone's screen is built from the design system, with made-up data                                | The restyled app does not exist yet to capture (D-162)                              |
| The primary button opens onboarding in the browser; "Try the demo"                     | "Get Nett" opens the download page; "Use it in your browser" opens the web app                       | Onboarding in the browser is not built, and the demo's address is not a setting yet |
| The top bar's "Get Nett", the hero's button and the closing band's are all the primary | One mint button on a page: the hero's. The others are a quiet control and an outline                 | One primary button on a screen (D-162)                                              |
| Until there is a post the blog page does not exist                                     | `/blog` exists with a card that says what will appear; nothing links to it until a post is published | A typed address gets words instead of an error (D-162)                              |
| The legal text is the web app's, not a copy                                            | The website's text is the source; the web app's copies are redirected at the cutover                 | One source, on the host the apps will link to                                       |
| Nothing about a plan or a trial anywhere                                               | The Terms draft describes the subscription, with no price                                            | D-173 and the Terms need to say what is being agreed to                             |

## Not built

- A share image for each page.
- A code to scan on the download page, for someone reading on a computer.
- The MCP guide's "Limits" and "What leaves Nett" sections. Each tool's entry in the reference states its own limits and what it sends, in the server's words.
- The JSON answers of the `news` function, for an inline result without a page change.
