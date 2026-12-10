# Onboarding: build the picture first, save it at the end

The seven steps people take before and just after they have an account, on the iPhone and on the web alike (owner decision, 10 Dec 2026, D-172). This page is the contract both apps and the server build against. Decisions: D-181..D-183, D-194..D-196.

## 1. The steps

| #   | Step                     | Asks                                                                                   | Leaves the device?          |
| --- | ------------------------ | -------------------------------------------------------------------------------------- | --------------------------- |
| 1   | Welcome                  | Nothing. "See what I can spend", "I have an account", "Explore the demo"               | No                          |
| 2   | Tap your banks           | Banks and wallets from the one catalog (`@nett/core` institutions)                     | No                          |
| 3   | Payday and salary        | The day of the month the salary arrives, and the take-home amount                      | No                          |
| 4   | What you pay every month | Rent, bills, loans, anything else, and at most one savings amount (fixed or a percent) | No                          |
| 5   | The reveal               | Nothing: shows the daily figure                                                        | No                          |
| 6   | Save it                  | Apple, Google or email; the news box (ticked by default, D-176)                        | Yes: sign-in, then the save |
| 7   | Checklist                | Nothing: what to set up next, filled from step 2                                       | Reads only                  |

- **Nothing typed leaves the device before step 6.** The catalog and its logos ship with each app.
  - **Web:** the picture lives in this origin's `localStorage`, never in a URL, and expires after 30 days. It is cleared once the save succeeds, on "Start again", on sign-out, and when the save answers `conflict`.
  - **iPhone:** the picture lives in the app's own container, cleared at the same moments.
- "I have an account" goes to sign-in and skips the steps. "Explore the demo" opens the demo and keeps the picture for later; the save refuses the demo workspace (`profiles.is_demo`).
- Every step can go back without losing what was typed. Leaving and coming back resumes at the step left.
- **The installed web app** (Home Screen, standalone) shows only "Continue with email" at step 6: an OAuth redirect leaves a Home Screen web app and strands the session in Safari, which is why the email code exists (D-046). The browser and the iPhone app show all three.

## 2. The picture

One versioned shape, `OnboardingPicture` in `@nett/core` (`onboarding.ts`), validated the same way on both apps and on the server:

```ts
interface OnboardingPicture {
  version: 1;
  institutions: string[]; // catalog codes; banks and wallets only; 0..20, no repeats
  payday: number; // day of the month 1..31; a day the month lacks means its last day
  salary: Money | null; // take-home, LKR, > 0, at most 100,000,000.00
  monthly: MonthlyItem[]; // 0..20, at most one savings item
}
type MonthlyItem =
  | { kind: 'rent' | 'bills' | 'loan' | 'other'; label: string; amount: Money } // label 1..40
  | { kind: 'savings'; label: string; amount: Money }
  | { kind: 'savings'; label: string; percentBp: number }; // 1..10000
```

Amounts are integer minor units through `money.ts` (typed with the shared parser, D-058), each more than 0 and at most 100,000,000.00. A picture that fails validation is refused whole, never trimmed. "Last working day" paydays are not in version 1: Sri Lanka's bank and Poya holidays would need a calendar Nett does not keep.

**Versions.** The app API deploys apart from installed iPhone builds, and a device only sends a picture, never receives one, so the rule runs one way: the server never refuses a picture an installed build's own check lets through. Adding, renaming or removing a key, or changing what a value means, makes version 2, and the server keeps accepting version 1, by version 1's rules, for as long as builds that send it are installed. A tighter rule or a new problem code applies to version 2 only, or to input no installed build's check lets through; each app shows a general message for a problem code it does not know. The catalog counts too: each build carries its own copy, so while builds that list a bank or wallet are installed, its row is never removed and its kind never changes.

The check is `parsePicture(input, catalog)`. It answers `{ ok: true, picture }` or `{ ok: false, problems }`, listing every problem as a path (`monthly.2.label`, `''` for the picture itself) and one code from `PICTURE_PROBLEMS`, which each app words for itself and the server answers as `invalid_input`. The picture it returns is a fresh copy holding only the shape's keys.

- **The catalog comes in as data** (`INSTITUTIONS` on the server, the same rows on a device), because the catalog module reads the parser registry, which never ships to the browser; only its banks and wallets can be picked (D-194).
- **The browser imports `@nett/core/onboarding.ts` by its own path,** never `@nett/core`, whose entry re-exports the parsers. `onboarding.ts` loads only `money.ts` and `planning/*` at runtime, and `packages/core/test/onboarding-imports.test.ts` fails when an import would reach further.
- **Strict:** a key the shape lacks is refused, and so is a list longer than its limit, without reading its items (D-194).
- **Labels** lose the Unicode White_Space around them, then hold 1 to 40 code points, counted the way Postgres and Swift count, and none of: a control character, a lone surrogate, a line or paragraph separator, a bidirectional control (Unicode's Bidi_Control, the marks included), a zero-width space, a word joiner, a byte order mark (D-195). The zero-width joiner and non-joiner stay: Sinhala and emoji need them.

**The same answers everywhere.** `packages/core/fixtures/onboarding-picture.json` holds what a device may send and, for each, the picture or the exact problem list, in order, with paths: every problem code, unknown keys at the top and nested, labels at the 40-code-point line with combining marks, surrogate pairs and joined emoji, white space dropped, a repeated institution, a wallet, a card network refused, version 2 refused, the largest amounts, both kinds of savings and a second savings item. It is made and checked as the estimate's file is (§3), and the iPhone's Swift port runs it with its own copy of the catalog. Swift's `Codable` ignores keys it does not know, so the port checks every object's keys against the shape itself and refuses the rest as `unknown_key`, listing several in one object in code-point order of their names (sort each key's `unicodeScalars` values; neither JavaScript's own key order nor a UTF-16 sort can be matched). `JSONSerialization` reads JSON's `true` as the number 1, so the port checks a value is a JSON number, not a boolean, before reading it as one; vectors put `true` where each kind of number belongs. A lone surrogate cannot travel in JSON, so that rule is tested in TypeScript only.

## 3. The reveal: one pure estimate

`estimateSafeToSpend(picture, { today, timeZone })` in `packages/core/src/onboarding.ts`, beside `parsePicture`, with no IO and built from the planning helpers that already exist (`paydaysAround` in `cycle.ts`, which clamps the payday to short months; `proposeSavings`; `truncateToWholeMajor`):

```
lastPayday  = the most recent payday on or before today (a day the month lacks is its last day)
nextPayday  = the first payday after today
cycleDays   = nextPayday − lastPayday
savings     = the savings item: fixed, or a percent of the salary rounded down to the rupee
leftover    = salary − Σ rent, bills, loans, other − savings
daily       = leftover ≤ 0 ? 0 : whole(leftover / cycleDays)
daysLeft    = nextPayday − today
assumedSpent = leftover ≤ 0 ? 0 : leftover − daily × daysLeft   (the even share of the days already gone, plus the rounding)
```

It assumes the person has spent evenly since payday, so it spreads the month's leftover over the whole cycle, not over the days left (proposed, owner to confirm: D-182). It returns `{ state: 'estimate', daily, leftover, cycleDays, lastPayday, nextPayday, daysLeft, assumedSpent }`, amounts as `Money` and days as `YYYY-MM-DD`. A negative leftover shows 0 and says the month's payments are more than the salary; a savings amount above the salary is refused at step 4. With no salary it returns `{ state: 'no_salary' }`: it shows nothing and asks for it. `today` is the moment; its calendar date in `timeZone` is today.

**Known time zones** (D-196). The estimate reads a zone as given only when it is `UTC`, `GMT` or an IANA Area/Location name (letter-led segments joined by at least one `/`), written exactly as the zone database writes it, that the platform's database knows (`Asia/Colombo`, `Europe/Kyiv`, `Etc/UTC`). Anything else reads as Asia/Colombo on every platform: an offset (`+05:30`), a fixed offset written as a name (`GMT+5`, `UTC+05:30`), an abbreviation (`PST`, `IST`), a one-word legacy name (`Japan`), a name in the wrong letter case (`asia/colombo`), an empty or unknown name. JavaScript's `Intl` reads offsets and any letter case, and Swift's `TimeZone(identifier:)` reads `GMT+5` and abbreviations, so each side checks the name's shape and letter case itself before it reads a date, and the vectors pin each case. A name an engine writes another way (V8 writes `Europe/Kyiv` as `Europe/Kiev`) stays as given. `profiles.timezone` is written from the device's own zone identifier, so an odd value there comes only from a bug.

**The same numbers on both apps:** the iPhone app ports the function to Swift, and both run one shared vectors file, `packages/core/fixtures/onboarding-estimate.json`, with an export script like the sender vectors'. A vector change fails whichever side was not updated. The vectors include payday 29, 30 and 31 in February of a leap and a common year (Swift's `DateComponents` rolls 31 February into March unless clamped), payday 31 in a 30-day month, today being payday, the days either side of it, a negative leftover, savings at 100 % and fixed at the whole salary, the largest amounts, moments either side of midnight in Colombo read in Colombo, UTC and zones behind and ahead of both, cycles and days left across a daylight-saving change in each direction, and a moment whose zone puts it in another year than UTC does. The time zone is the device's before sign-up; the save stores it on the profile when the profile has none, so the server computes the same dates.

**Counting days on the iPhone.** The Swift port reads dates with `Calendar(identifier: .gregorian)` set to the given zone, never `Calendar.current`: a Sri Lankan iPhone may be set to the Buddhist calendar, whose years and months are not these. It counts calendar days between dates (`dateComponents([.day], from:to:)` on the start of each day), never seconds divided by 86,400: a cycle across a daylight-saving change is an hour short or long, and the vectors catch a day lost that way.

**How the vectors are made.** Both shared files, this one and the picture's (§2), are written by hand in `packages/core/src/onboarding-estimate-vectors.ts` (its cases about time in `onboarding-estimate-zone-vectors.ts`, the pictures and figures they share in `onboarding-estimate-vector-kit.ts`) and `onboarding-picture-vectors.ts`, each answer worked out on paper, so the tests check the functions against them and never against themselves. An estimate vector is `{ why, picture, today, timeZone, expected }`: `today` an ISO 8601 UTC instant with milliseconds (`2027-04-24T18:30:00.000Z`), `expected` exactly the function's result. A picture vector is `{ why, input, expected }`, `input` being JSON data. `bun scripts/export-onboarding-vectors.ts` writes both files with `JSON.stringify`, every character outside printable ASCII as a `\uXXXX` escape so the files show what each vector holds (oxfmt leaves them alone), and refuses a vector the functions disagree with; `--check` says whether either drifted. `bun run test` fails when a file differs from what the script writes or when a case §2 or this section promises is missing (`packages/core/test/onboarding-estimate-vectors.test.ts`, `onboarding-picture-vectors.test.ts`). To change a vector: edit the TypeScript, run the script, commit both.

## 4. Saving the picture (step 6)

1. The person signs in with Apple, Google or an email code. A new account and an existing one that has not been set up are treated alike.
2. The app calls **`onboarding.savePicture(ctx, { picture, newsOptIn, consentVersion, clientId })`**: a web Server Action, and app API `POST /v1/onboarding/picture`. It is open without a subscription (D-172, billing.md §4) and refused for the demo workspace.
3. **Already set up?** Under a lock on the person's profile row (`FOR UPDATE`, so two devices saving at once queue), the save answers `conflict` when any of these is true:
   - the profile's `onboarding` already records a saved picture;
   - any place of kind bank, credit card, wallet, investment or person exists;
   - any income place exists that `bootstrap_owner` did not make;
   - any non-void transaction exists.

   The system places and default categories every account starts with never count. On `conflict` the app clears its copy and offers to open the account as it is.

4. **Once only per device:** a repeat with the same `clientId` (a UUID the device made at step 1, kept in `nett.onboarding_saves`) returns the first result. The `clientId` is looked up before the "already set up" test, so a retry after a lost answer gets the first result, not `conflict`.
5. In one transaction:
   - a place for each picked institution (bank account or wallet by the catalog's kind), named after it, balance unknown, spending money on (D-129's default);
   - the salary as an income source (`is_salary`), with the payday day and the typed amount as its expected amount;
   - each rent, bill, loan or other item as a **reserved item** (`nett.plan_reserved_items`: kind, label, amount);
   - the savings item as a reserved item of kind `savings` (held back, no transfer yet): a percent becomes its amount in rupees on the typed salary. When the person picks where savings go in Plan, the item stays for the rest of the current cycle and becomes the plan's savings target, with D-129's proposal and transfer, when the next cycle opens; the figure never jumps mid-cycle.
   - **a typed pay cycle:** `pay_cycles` from `lastPayday` to `nextPayday − 1`, with the typed salary as its income, `basis = 'typed'` (a new column; every other cycle is `observed`), `savings_status = 'none'`, `assumed_spent_minor` set to the estimate's `assumedSpent`, and `counted_from` set to today (new columns; on observed cycles 0 and null);
   - the first day Nett counts (`profiles.track_from`) left as D-057 sets it (the 1st of this month unless the person chose a day); the typed cycle's `counted_from`, not Track from, is what keeps spending from being counted twice;
   - every date and amount recomputed on the server from the picture in the profile's time zone (`profiles.timezone`); the device's figure was for display only;
   - the news consent record (D-176), when `newsOptIn` is true and the account's email is confirmed (Apple, Google and the email code all confirm it);
   - `profiles.onboarding.picture_saved_at`.
6. The device clears its copy of the picture only after the server's answer arrives.

## 5. Safe to spend after the save

- **Home follows D-129 as it stands until the owner decides (proposed, owner to confirm: D-183).** Before a real payday has been seen, Home shows no Safe to spend figure, as D-129 says today. The estimate appears in two places only: the reveal (step 5) and the checklist (step 7), whose first line reads "Your estimate: Rs <daily> a day until payday, from what you typed" until the first real salary lands. The save still creates the typed pay cycle with its `assumed_spent_minor` and `counted_from`, so the data is ready either way, and D-129 ignores cycles with `basis = 'typed'`.
- **Reserved items are the one source.** The plan's reserved amount is the sum of `nett.plan_reserved_items`; `plan_settings.reserved_minor` is derived from them and never written directly. The migration moves an existing amount into one item named "Reserved". A write of the total from an existing caller (`setPlan` section `reserved`, MCP `set_plan`, installed iPhone builds) sets the "Reserved" item to the new total less the other items, and is refused as `invalid_input` when that would be negative. Linking an item to a recurring charge Nett found (from the item's menu) removes the item, so the charge is never counted twice.
- **Wallets need a balance.** A wallet's balance counts as known only once something anchors it (a count, an opening balance), as for banks (ARCHITECTURE §3.4 changes with the implementing pull request). Until then it is left out of spending money instead of counting as zero, which would make the figure read 0 for anyone who picked a wallet. A pass-through wallet that always nets to zero loses nothing by it. This is a Safe to spend change, made by Safe to spend's owner before onboarding ships.

**If the owner confirms Home showing the estimate** (D-183), D-129 reads the typed cycle with these changes, built then by Safe to spend's owner and not before:

- **Two additions for a typed cycle:** `spent` adds its `assumed_spent_minor`, and real spending counts only from its `counted_from` (`[max(starts_on, counted_from), yesterday]`), so a card purchase that posts later, an entry dated before the save, or an earlier Track from can never be counted on top of the assumption. On the save day the figure on Home is exactly the reveal's: D-129's `incomeLeft` is `leftover − assumedSpent = daily × daysLeft`, so its daily budget is `daily`. `spentPersonal` (what was actually spent) never includes the assumption. ARCHITECTURE §5.8 changes with the implementing pull request.
- **The view says why.** `SafeToSpend` gains `basis: 'typed' | 'observed'`. With `typed`, both apps label the figure "estimate" with one line ("from what you typed").
- **When the estimate gives way.** The typed cycle covers only the current cycle. At the next payday the real salary lands and income landing (D-129) opens an observed cycle as it does for everyone; the label goes. If that salary is more than 15 % from the typed amount and no payer is known yet, it is not recognised as salary: the typed cycle runs past its end as D-129 already handles a late payday (`payday_late`, for up to `default_cycle_days`), then shows that no payday was seen (`no_payday`) until the person marks the salary, as it does today for anyone whose salary Nett has not seen.

## 6. The checklist (step 7)

Built from the state the server already has, so it is the same on both apps; nothing new is stored but dismissals:

| Item                                       | Shown for                   | Done when                                                   |
| ------------------------------------------ | --------------------------- | ----------------------------------------------------------- |
| Your estimate: Rs daily a day until payday | everyone who typed a salary | the first real salary lands (it is information, not a task) |
| Import a statement from Bank               | each picked bank            | a statement for that place reconciled                       |
| Send Bank's texts to Nett                  | each picked bank            | a bank SMS for that place arrived                           |
| Enter Wallet's balance                     | each picked wallet          | the wallet's balance is anchored                            |
| Turn on notifications                      | everyone                    | a push target is registered                                 |
| Add Face ID or a passkey                   | everyone                    | one exists                                                  |

Dismissing an item hides it for that person; it never marks it done.

## 7. What already exists, and what replaces it

- The web's four-step onboarding (`/onboarding`) and its Home card are replaced by this flow. The profile's `onboarding` jsonb keeps its keys; `picture_saved_at` is added.
- Installed iPhone builds still send `PATCH /v1/me` for their own onboarding; it keeps working until those builds are gone.
- **Start over** (D-114) wipes the picture's results with the rest of the workspace and clears `picture_saved_at`, so the flow runs again afterwards; the first day the person picked in Start over stands, as it does today. `plan_reserved_items` and the per-device save records are wiped; they are not in `workspace_kept_tables()`.
- **Contract additions:** `@nett/core` `onboarding.ts` and `estimateSafeToSpend`; `SafeToSpend.basis` (only if the owner confirms D-183); `POST /v1/onboarding/picture` with its fixture and NettKit contract case in the same pull request; `pay_cycles.basis`, `assumed_spent_minor` and `counted_from`; `nett.plan_reserved_items` (with `kind`); `nett.onboarding_saves`.

## 8. Look and motion

On the design system (docs/design/): the lit slab with the live figure on every step, the equals-sign progress bars, real bank logos on the tiles. Every animation (the bars filling, the figure rolling, the sign-in buttons arriving) has a Reduce Motion path that changes the value with no movement. Screenshots of every step at 390 pt and 1440 px, light and dark, with a written self-critique, before any step counts as done.
