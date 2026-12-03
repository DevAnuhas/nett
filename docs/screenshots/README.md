# UI screenshots

Synthetic fixtures only (`apps/web/src/dev/fixtures/**`): invented banks, merchants, people and amounts.
Each screen is captured at 390×844 and 1440×900, light and dark: `<screen>-<width>-<theme>.png`.

| Folder             | What                                                                                                                                                                                                                                              |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkpoint-1/`    | Design system (`/dev/design`, with the sheet open) and the empty Home shell                                                                                                                                                                       |
| `checkpoint-2/`    | Home (with data, empty, sections not ready), Questions (+ something-else picker), Import (upload, reconciled, held by a wrong row, held by a gap between statements)                                                                              |
| `final/`           | Timeline (list, no match, evidence sheet), sign-in, offline                                                                                                                                                                                       |
| `ux-review/`       | Independent UX review: findings with before/after evidence and the report (`ux-review/README.md`)                                                                                                                                                 |
| `production-demo/` | The live demo workspace at nett-ledger.vercel.app (seeded synthetic data, 3 Dec 2026): Home, Questions, Timeline, an account, Import, Plan, People, Settings                                                                                      |
| `sign-in-code/`    | Email-code sign-in at 390 wide only: email step, code step, a wrong code, the hourly and per-address limits, the passkey card after signing in (`bun apps/web/scripts/sign-in-screenshots.ts http://localhost:3218` against a fixture dev server) |

Regenerate (no database or session needed):

```sh
cd apps/web && NETT_UI_FIXTURES=1 bunx next dev -p 3217   # dev only; ignored in production builds
bun apps/web/scripts/screenshots.ts checkpoint-2 http://localhost:3217
```

The `nett-fixture` cookie picks a scenario: `default`, `empty`, or `error` (every section reports "Not ready yet").
