# Onboarding: build the picture first, save it at the end

The seven steps people take before and just after they have an account, on the iPhone and on the web alike (owner decision, 10 Dec 2026, D-172). This page is the contract both apps and the server build against. Decisions: D-181..D-183.

## 1. The steps

| #   | Step                     | Asks                                                                          | Leaves the device?          |
| --- | ------------------------ | ----------------------------------------------------------------------------- | --------------------------- |
| 1   | Welcome                  | Nothing. "See what I can spend", "I have an account", "Explore the demo"      | No                          |
| 2   | Tap your banks           | Banks and wallets from the one catalog (`@nett/core` institutions)            | No                          |
| 3   | Payday and salary        | The payday rule and the take-home salary                                      | No                          |
| 4   | What you pay every month | Rent, bills, loans, savings (an amount or a percent of salary), anything else | No                          |
| 5   | The reveal               | Nothing: shows the daily figure                                               | No                          |
| 6   | Save it                  | Apple, Google or email; the news box (ticked by default, D-176)               | Yes: sign-in, then the save |
| 7   | Checklist                | Nothing: what to set up next, filled from step 2                              | Reads only                  |

- **Nothing typed leaves the device before step 6.** The catalog and its logos ship with each app. The web keeps the picture in the browser's storage for this origin only; the iPhone keeps it in the app's own container. Both are cleared once the save succeeds, and on "Start again".
- "I have an account" goes to sign-in and skips the steps. "Explore the demo" opens the demo and keeps the picture for later.
- Every step can go back without losing what was typed. Leaving and coming back resumes at the step left.

## 2. The picture

One versioned shape, `OnboardingPicture` in `@nett/core` (`onboarding.ts`), validated the same way on both apps and on the server:

```ts
interface OnboardingPicture {
  version: 1;
  institutions: string[]; // catalog codes; banks and wallets only; 0..20, no repeats
  payday: { kind: 'day'; day: number } | { kind: 'last_working_day' }; // day 1..31
  salary: Money | null; // take-home, LKR, > 0
  monthly: MonthlyItem[]; // 0..20
}
type MonthlyItem =
  | { kind: 'rent' | 'bills' | 'loan' | 'other'; label: string; amount: Money } // label 1..40
  | { kind: 'savings'; label: string; amount: Money }
  | { kind: 'savings'; label: string; percentBp: number }; // 1..10000
```

Amounts are integer minor units through `money.ts` (typed with the shared parser, D-058). A picture that fails validation is refused whole, never trimmed.

## 3. The reveal: one pure estimate

`estimateSafeToSpend(picture, { today, timeZone })` in `@nett/core` planning, with no IO:

```
lastPayday   = the payday rule's most recent date on or before today
nextPayday   = the rule's next date after today
cycleDays    = nextPayday − lastPayday
savings      = Σ savings items (a percent is of the salary, rounded down to the rupee)
leftover     = salary − Σ rent, bills, loans, other − savings
daily        = leftover ≤ 0 ? 0 : whole(leftover / cycleDays)
```

It assumes the person has spent evenly since payday, so it spreads the month's leftover over the whole cycle, not over the days left; it says so ("an estimate from what you typed"). It returns `{ daily, leftover, cycleDays, nextPayday }`. A negative leftover shows 0 and says the month's payments are more than the salary. With no salary it shows nothing and asks for it.

**The same numbers on both apps:** the iPhone app ports the function to Swift and both are run against one file of shared vectors (`packages/core/test/fixtures/onboarding-estimate.json`), the way the sender vectors are shared today. A vector change fails whichever side was not updated.

## 4. Saving the picture (step 6)

1. The person signs in with Apple, Google or an email code. A new account and an existing empty one are treated alike.
2. The app calls **`onboarding.savePicture(ctx, { picture, newsOptIn, consentVersion, clientId })`**: web Server Action, app API `POST /v1/onboarding/picture`. It is open without a subscription (D-172, billing.md §4).
3. In one transaction:
   - a place for each picked institution (bank account or wallet by the catalog's kind), named after the institution, balance unknown, spending money on (D-129's default);
   - the salary as an income source (`is_salary`), with the payday rule and the typed amount as its expected amount;
   - the savings item as the plan's savings target (fixed or percent);
   - each other monthly item as a labelled reserved amount: a new `nett.plan_reserved_items` (label, amount, owner) whose sum is what `plans.reserved_minor` holds, kept equal by the use-cases that write either, so D-129's formula subtracts it unchanged until the person links an item to a recurring charge Nett finds;
   - **a typed pay cycle**: `pay_cycles` from `lastPayday` to `nextPayday − 1` with the typed salary as its income and a new column `basis` = `typed` (existing and observed cycles are `observed`), so Safe to spend runs through D-129's formula unchanged from the first minute;
   - the first day Nett counts (`profiles.track_from`, D-057) set to `lastPayday`, so the typed cycle and the spending it counts start on the same day;
   - the news consent record (D-176) when `newsOptIn` is true;
   - onboarding marked saved.
4. **Once only.** `clientId` (a UUID the device made at step 1) makes a repeat return the first result. A workspace that already has places of its own or a saved onboarding answers `conflict`, and the app offers to sign in to that account as it is.
5. The device clears its copy of the picture only after the server's answer arrives.

## 5. "Estimate" until something confirms it

- A cycle with `basis = 'typed'` makes Safe to spend's view say `basis: 'typed'`, and both apps label the figure "estimate" with one line why ("from what you typed").
- The first salary the ledger sees (an SMS or a statement row from the salary source, D-129's income landing) replaces the typed cycle with an observed one; the label goes.
- A place's balance stays "not known yet" until a statement, an opening balance or a count anchors it (ARCHITECTURE §3.4). Typed numbers never set a balance.

## 6. The checklist (step 7)

Built from the state the server already has, so it is the same on both apps and nothing new is stored but dismissals:

| Item                           | Shown for                  | Done when                             |
| ------------------------------ | -------------------------- | ------------------------------------- |
| Import a statement from <bank> | each picked bank or wallet | a statement for that place reconciled |
| Send <bank>'s texts to Nett    | each picked bank           | a bank SMS for that place arrived     |
| Turn on notifications          | everyone                   | a push target is registered           |
| Add Face ID or a passkey       | everyone                   | one exists                            |

Dismissing an item hides it for that person; it never marks it done.

## 7. Look and motion

On the design system (docs/design/): the lit slab with the live figure on every step, the equals-sign progress bars, real bank logos on the tiles. Every animation (the bars filling, the figure rolling, the sign-in buttons arriving) has a Reduce Motion path that changes the value with no movement. Screenshots of every step at 390 pt and 1440 px, light and dark, with a written self-critique, before any step counts as done.
