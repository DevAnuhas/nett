# Proposed in the build: Home, Questions, widgets (ui-today)

Rows for "Proposed in the build" in `docs/ios/DECISIONS-FOR-OWNER.md`. Everything else on these
screens uses the web's wording and behaviour (`apps/web/src/app/(app)/page.tsx`, `/questions`).

| Where | Chosen (proposed) | Alternative |
| ----- | ----------------- | ----------- |
| Home, large title | A greeting by the owner's clock: "Good morning, Dilan" (afternoon from 12:00, evening from 18:00; no name → "Good morning") | "Home" (the web has no greeting) |
| Home hero, over budget | "Over by Rs 1,200.00 today" in system red under the figure (§10.2's words) | The web's "Rs 1,200.00 over today’s share" in amber |
| Home hero, "After savings and set-asides." | Behind an ⓘ button (44 pt), as on the web | Always shown under the facts |
| Home, This cycle | Adds a "Left this cycle" row (the cycle's remaining, never below zero) that opens Plan; "Spent", category rows and "n more categories in the timeline" open Spending | Spent only, as the web (the hero's facts already say what is left); categories opening the Timeline filtered by category (needs a route with a category) |
| Home, caps | Bar in mint, or orange once over; "Over the Rs 20,000.00 cap" in orange | Red when over |
| Home, account rows | The web's chips: "Verified to 1 Dec" plus "Estimated since 2 Dec" when lines are pending; a fixed deposit shows "Accrued to today" and "Matures 1 Jun 2027" | Strictly one chip per row |
| Home, chips look | Outlined capsules, no fill: verified mint with "=", stale orange with a clock, others muted | Filled tinted chips like the web (§10.3 says no tinted surfaces) |
| Home, SMS-only place | "Import a statement to see the balance" under the row opens the statement file picker (`.importFile`) | The Import screen (`.importList`) |
| Home, no accounts | "Import a statement" is Home's one `.borderedProminent` button | Bordered |
| Questions, answer buttons | Full-width `.bordered`; the best guess tinted mint and semibold, the rest in the text colour; no `.borderedProminent` in question lists (a page of cards would show many primary buttons, trust rule 4) | The best guess `.borderedProminent` |
| Questions, group buttons | Every option reads "File <n> as <label>", also for people and transfers ("File 12 as Ama owes me", "File 3 as Transfer to Sampath savings") | A verb per kind ("Ama owes me for all 12") |
| Questions, single buttons | The server's option labels as they are ("Groceries", "Skip this cycle") | "File as Groceries" |
| Questions, snackbar wording | Group: "Filed 12 as Groceries · Saved as a rule" (+ " · It also filed 3 more the rule matched"). Single: "Filed as Groceries · Saved as a rule" with Undo; "Answered: Skip this cycle" with View (or OK when there is nothing to open) | The web's two-line toasts ("Filed 12" / "Saved as a rule: <summary>.") |
| Questions, after Undo | A VoiceOver announcement "Rule removed. 12 transactions are back in Questions." and the card comes back; no second snackbar | A second snackbar with the same words |
| Questions, a failed answer | An alert: "That changed in the meantime" / "You're offline" / "Too many at once" / "That didn't save", with the server's message; the card comes back (answered elsewhere: it stays gone and the queue is read again) | An inline banner |
| Questions, swipes | Leading = the best guess (full swipe allowed), never for a void or a cash count; trailing = "Something else" | No full swipe |
| Questions, void options | A confirmation dialog "Void this payment?" stating the consequence, destructive button named by the option | The web's arm-then-tap-again |
| Questions, links (`focus`) | Scrolls to the question or its group and outlines it in mint for 3 s; a link to a question not listed says "…already answered, or it is one of the payments in a group below." when groups are open | The web opens the one-by-one list (needs an endpoint listing every open question; the app API has only the grouped queue) |
| Questions, all merchants taught | Under "Teach nett: 9 of 9 merchants": "Every merchant is taught. New ones appear here after your next import." | The heading alone, as the web |
| Questions, dismiss | Not offered: the web's Questions page has no dismiss (`dismissQuestion` stays unused) | A "Dismiss" context-menu action |
| Widget, Lock Screen privacy | Amounts `.privacySensitive()` (hidden until unlocked) — owner question D1 | Always shown |
| Widget, stale | After 6 hours, or once the day has changed (the phone's time zone): the figure muted, "Updated 7 hr ago" in orange with a clock, and (medium) "Open nett to update" | 6 hours only (a figure from 23:00 would read as today's after midnight) |
| Widget, "Updated …" | "Updated just now / 12 min ago / 3 hr ago / yesterday / 3 days ago", entries every 5 min for the first hour, then hourly | A live `Text(date, style: .relative)` ("2 hr, 5 min") |
| Widget, nothing set up | "Add an account in nett to see what’s safe to spend." instead of Rs 0.00 (the snapshot carries `hasBasis`, additive to §6) | Show Rs 0.00 |
| Widget, signed out | "Open nett and sign in to see what’s safe to spend." (Lock Screen: "Sign in to nett", inline "nett: sign in") | An empty widget |
| Widget, medium | Left: the figure; right: the open questions as a link to Questions ("3 questions", `nett://open/questions`), "Counted 9 days ago" and the Count cash button | Count cash only |
| Widget, inline (Lock Screen) | "Rs 6,659 safe today" (whole rupees, D-039 style) | The exact figure |
| Widget, circular (Lock Screen) | "Rs" over a compact figure that never rounds up: 6,658 / 146k / 14m | A gauge of the cycle's days |
| Count cash intent | `supportedModes = .foreground` (iOS 26's replacement for `openAppWhenRun = true`, which is deprecated and would warn); not discoverable as a shortcut of its own; the pending route expires after 10 minutes | `openAppWhenRun` (deprecated); offered in Shortcuts |
