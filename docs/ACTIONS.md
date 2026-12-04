# Actions audit (UI run 6)

Every button, link and action in the web app, against the owner's rules (D-055):

- Labels say the outcome.
- Anything that writes either previews the change or offers Undo for at least 8 s.
- Anything that cannot be undone goes through the ConfirmSheet, styled destructive when it destroys.
- One primary button per screen.
- Pressed, loading and done states.
- Navigation looks like navigation.

**How to read the table**

- **New label:** "—" means unchanged. Every changed label is a proposal, marked _proposed: owner to confirm_.
- **Safeguard:**
  - _preview_: the screen shows what will be written before the tap.
  - _undo_: a toast with Undo for 10 s.
  - _confirm_: the ConfirmSheet.
  - _edit_: change it again in place.
- **Status:**
  - _fixed_: changed in this run.
  - _no change needed_: already met the rules.
  - _owned by another stream_: that stream's files; the gap is listed for them.
  - _gap: engine_: needs a server action that does not exist yet.

**States everywhere.**

- **Pressed:** every `Button` scales down. Rows, chevron links, the tab bar and the sidebar now fill or dim while pressed (fixed).
- **Loading:** async buttons are `aria-busy` with a soft pulse and take no second tap. Nav links show the pending bar.
- **Done:** a toast says what happened. Buttons that stay on screen show a tick and "Saved" (`ActionButton`).

## Shell

| Screen | Action                                    | Current label                  | New label | Reversible?   | Safeguard | Status              |
| ------ | ----------------------------------------- | ------------------------------ | --------- | ------------- | --------- | ------------------- |
| Shell  | Tab bar and sidebar links                 | Home, Questions, Timeline, …   | —         | yes (nav)     | —         | fixed: pressed fill |
| Shell  | Add a payment (+ in the tab bar, sidebar) | Add a payment                  | —         | n/a (opens)   | —         | no change needed    |
| Shell  | Account menu → Appearance                 | Match this device, Light, Dark | —         | yes           | edit      | no change needed    |
| Shell  | Account menu → Sign out                   | Sign out                       | —         | yes (sign in) | —         | no change needed    |
| Shell  | Skip to content                           | Skip to content                | —         | yes (nav)     | —         | no change needed    |

## Home

| Screen | Action                                            | Current label               | New label           | Reversible?                                                       | Safeguard                      | Status                                                         |
| ------ | ------------------------------------------------- | --------------------------- | ------------------- | ----------------------------------------------------------------- | ------------------------------ | -------------------------------------------------------------- |
| Home   | Continue setup                                    | Continue setup              | —                   | yes (nav)                                                         | —                              | no change needed: Home's one primary while setup is unfinished |
| Home   | Import a statement (no accounts yet)              | Import a statement (filled) | — (now outline)     | yes (nav)                                                         | —                              | fixed: one primary per screen                                  |
| Home   | Add an account (Safe to spend, no accounts)       | Add an account              | —                   | yes (nav)                                                         | —                              | no change needed                                               |
| Home   | Account rows → that account's timeline            | the account                 | —                   | yes (nav)                                                         | —                              | fixed: chevron and pressed fill                                |
| Home   | Import a statement to see the balance             | grey text link              | — (accent, chevron) | yes (nav)                                                         | —                              | fixed                                                          |
| Home   | Questions → See all                               | grey text link              | — (accent, chevron) | yes (nav)                                                         | —                              | fixed                                                          |
| Home   | This cycle: category rows → timeline              | the category                | —                   | yes (nav)                                                         | —                              | fixed: chevron and pressed fill                                |
| Home   | This cycle: "<n> more categories in the timeline" | grey text link              | — (accent, chevron) | yes (nav)                                                         | —                              | fixed                                                          |
| Home   | Answer a question on the Home card                | the option ("Groceries")    | —                   | rule only: Undo removes the rule, the answer stays filed; else no | preview (the card); rule: undo | fixed: Undo now 10 s; plain answers are a gap: engine (below)  |
| Home   | How this is worked out (Safe to spend)            | icon, named                 | —                   | yes (toggle)                                                      | —                              | no change needed                                               |
| Home   | Install card: dismiss                             | icon "Dismiss"              | —                   | yes                                                               | —                              | no change needed                                               |

## Questions

| Screen    | Action                                     | Current label                               | New label                                                                                                       | Reversible?                                                       | Safeguard             | Status                 |
| --------- | ------------------------------------------ | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------- | ---------------------- |
| Questions | Answer with an option                      | the option ("Groceries", "Rent")            | —                                                                                                               | rule only: Undo removes the rule, the answer stays filed; else no | preview; rule: undo   | fixed: Undo now 10 s   |
| Questions | Answer a merchant group                    | the option                                  | —                                                                                                               | yes                                                               | undo                  | fixed: Undo now 10 s   |
| Questions | Void option on a card ("It was cancelled") | "Tap again to confirm: <option>" (two taps) | sheet "Void this transaction?", button "Void this transaction", cancel "Keep it" (_proposed: owner to confirm_) | no                                                                | confirm (destructive) | fixed: no more two-tap |
| Questions | Something else → Void → Void it            | Void it                                     | — (now opens the same sheet)                                                                                    | no                                                                | confirm (destructive) | fixed                  |
| Questions | Something else → Remember for <merchant>   | native checkbox                             | — (a switch)                                                                                                    | yes                                                               | undo (the rule)       | fixed                  |
| Questions | Something else → a place                   | the place                                   | —                                                                                                               | rule: yes                                                         | preview; rule: undo   | no change needed       |
| Questions | Skip for now                               | Skip for now                                | —                                                                                                               | yes                                                               | —                     | no change needed       |
| Questions | Previous, Next question                    | icons, named                                | —                                                                                                               | yes (nav)                                                         | —                     | no change needed       |
| Questions | Count the cash (cash-count card)           | Save count                                  | —                                                                                                               | no                                                                | preview (the amount)  | no change needed       |

## Timeline and Spending

| Screen   | Action                                   | Current label                     | New label                                          | Reversible? | Safeguard | Status                          |
| -------- | ---------------------------------------- | --------------------------------- | -------------------------------------------------- | ----------- | --------- | ------------------------------- |
| Timeline | Account, Category, State filters         | Radix select chips                | — (nett Select chips)                              | yes         | —         | fixed                           |
| Timeline | Date filter trigger                      | "2026-11-03 to 2026-11-09"        | "3 Nov to 9 Nov" (_proposed: owner to confirm_)    | yes         | —         | fixed                           |
| Timeline | Date filter: From, To                    | native date inputs                | — (nett date pickers)                              | yes         | —         | fixed                           |
| Timeline | Date filter: apply                       | Show                              | Show these dates (_proposed: owner to confirm_)    | yes         | —         | fixed                           |
| Timeline | Date filter: clear                       | Any date                          | —                                                  | yes         | —         | no change needed                |
| Timeline | Date picker: clear one date              | —                                 | Clear the date (new; _proposed: owner to confirm_) | yes         | —         | fixed                           |
| Timeline | Clear all filters                        | Clear                             | Clear filters (_proposed: owner to confirm_)       | yes         | —         | fixed                           |
| Timeline | Transaction rows → detail                | the transaction                   | —                                                  | yes (nav)   | —         | fixed: chevron and pressed fill |
| Timeline | Show older                               | Show older                        | —                                                  | yes (nav)   | —         | no change needed                |
| Timeline | Detail → Answer the question             | Answer the question               | —                                                  | yes (nav)   | —         | no change needed                |
| Timeline | Empty: Clear filters, Import a statement | Clear filters, Import a statement | —                                                  | yes (nav)   | —         | no change needed                |
| Spending | Period, group by                         | segmented                         | —                                                  | yes         | —         | no change needed                |
| Spending | Dates (custom period)                    | native date inputs                | — (nett date pickers)                              | yes         | —         | fixed                           |
| Spending | By project                               | grey text link                    | — (accent, chevron)                                | yes (nav)   | —         | fixed                           |

## Plan and People

| Screen | Action                                       | Current label                                                | New label                                                                                                 | Reversible?      | Safeguard                | Status                           |
| ------ | -------------------------------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------ | -------------------------------- |
| Plan   | Open a section's sheet (Edit, Add, …)        | Edit, Update price, …                                        | —                                                                                                         | n/a (opens)      | —                        | no change needed                 |
| Plan   | Category, account and person choices         | Radix selects                                                | — (nett Select)                                                                                           | yes              | —                        | fixed                            |
| Plan   | Save cap, price, savings plan                | Save …                                                       | —                                                                                                         | yes              | preview (the form); edit | no change needed                 |
| Plan   | Add a goal, project or shared bill: save     | Save goal, Save project, Save shared bill                    | Add <name> ("Add goal" before a name; the iPhone app's)                                                   | yes              | preview (the form); edit | fixed: parity P2                 |
| Plan   | Add income                                   | (none: only an agent could)                                  | Add income; button "Add <name>" (the iPhone app's)                                                        | yes              | preview (the form); edit | fixed: parity P2                 |
| Plan   | Edit an income, goal, project or shared bill | (none: add only)                                             | Edit, named "Edit <name>"; "Save <name>" for an income, "Save changes" for the rest (the app's)           | yes              | preview (the form); edit | fixed: parity P2 (owner, 4 Dec)  |
| Plan   | Project status                               | (none)                                                       | Status: Active, Done, Archived, in Edit project (the app's)                                               | yes              | edit                     | fixed: parity P2 (owner, 4 Dec)  |
| Plan   | Reserved each cycle: save                    | Save                                                         | Save reserved amount (_proposed: owner to confirm_)                                                       | yes              | preview; edit            | fixed                            |
| Plan   | Remove cap                                   | Remove cap (ghost, one tap)                                  | — (destructive; sheet "Remove the cap on <category>?", _proposed: owner to confirm_)                      | no (re-enter it) | confirm (destructive)    | fixed                            |
| Plan   | Shared bill: shares                          | number fields with OS spinners                               | — (no spinner; arrows still step)                                                                         | yes              | —                        | fixed                            |
| People | Add person, Save person                      | Add person, Save person                                      | —                                                                                                         | edit             | preview                  | no change needed                 |
| People | Settle up with <name>, Record settlement     | Settle up with <name>, Record settlement                     | —                                                                                                         | no               | preview (the amount)     | gap: engine (no Undo; see below) |
| People | History                                      | ghost button                                                 | — (accent, chevron)                                                                                       | yes (nav)        | —                        | fixed                            |
| People | Shared bills → Edit in Plan                  | grey text link                                               | — (accent, chevron)                                                                                       | yes (nav)        | —                        | fixed                            |
| Rules  | Undo rule                                    | Undo rule (outline), dialog "Undo rule" / "Keep it"          | — (destructive; ConfirmSheet adds "This cannot be redone.", _proposed: owner to confirm_)                 | no               | confirm (destructive)    | fixed                            |
| Rules  | After Undo: Go to Questions                  | (a toast: Rule removed. 1 transaction is back in Questions.) | a row above the list with the server's count, and "Go to Questions" when any went back (the iPhone app's) | yes (nav)        | —                        | fixed: parity P2 (owner, 4 Dec)  |
| Rules  | Undone rules                                 | (hidden)                                                     | listed apart in a muted "Undone" section, "Undone 30 Oct", no actions (the app's)                         | n/a              | —                        | fixed: parity P2 (owner, 4 Dec)  |

## Import, Fast add, Count cash

| Screen     | Action                                             | Current label                                  | New label                                                                                | Reversible? | Safeguard                        | Status                          |
| ---------- | -------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------- | -------------------------------- | ------------------------------- |
| Import     | Choose a file, or drop one                         | Choose a file                                  | —                                                                                        | n/a         | —                                | no change needed                |
| Import     | Send the statement                                 | (uploaded at once)                             | sheet "Import this statement?", button "Import statement" (_proposed: owner to confirm_) | no          | confirm                          | fixed                           |
| Import     | Result: Answer <n> questions, See the transactions | as is                                          | —                                                                                        | yes (nav)   | —                                | no change needed                |
| Import     | Result: Import another, Back to Home               | ghost buttons                                  | — (outline secondaries)                                                                  | yes (nav)   | —                                | fixed                           |
| Import     | Recent imports, verified accounts rows             | the import, the account                        | —                                                                                        | yes (nav)   | —                                | fixed: chevron and pressed fill |
| Fast add   | Paid from, Category                                | Radix selects                                  | — (nett Select)                                                                          | yes         | —                                | fixed                           |
| Fast add   | Receipt photo                                      | browser file widget "Receipt photo (optional)" | Add a receipt photo, then the file name with Remove (_proposed: owner to confirm_)       | yes         | —                                | fixed                           |
| Fast add   | Add payment                                        | Add payment                                    | —                                                                                        | no          | preview (amount and description) | gap: engine (no Undo)           |
| Count cash | Count cash, Save count, Done                       | as is                                          | —                                                                                        | no          | preview                          | no change needed                |

## Settings

| Screen   | Action                                      | Current label                                                      | New label                                                                                        | Reversible?  | Safeguard                          | Status                                                                     |
| -------- | ------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------ | ---------------------------------- | -------------------------------------------------------------------------- |
| Settings | Section jump links (desktop)                | Profile, Accounts, …                                               | —                                                                                                | yes (nav)    | —                                  | no change needed                                                           |
| Settings | Time zone, Evening digest at, Cash count on | native selects                                                     | — (nett Select; time zones searchable)                                                           | yes          | edit                               | fixed                                                                      |
| Settings | Save profile                                | Save profile                                                       | — (shows "Saved" with a tick after; _proposed: owner to confirm_)                                | yes          | edit                               | fixed                                                                      |
| Settings | Alerts on this device                       | small switch                                                       | — (50 × 30 switch)                                                                               | yes          | —                                  | fixed                                                                      |
| Settings | Agent token: Revoke                         | grey "Revoke", dialog "Revoke"                                     | destructive "Revoke"; ConfirmSheet button "Revoke <name>" (_proposed: owner to confirm_)         | no           | confirm (destructive)              | fixed                                                                      |
| Settings | Connected app: Disconnect                   | grey "Disconnect", dialog "Disconnect", named "Revoke <name>"      | destructive "Disconnect"; ConfirmSheet button "Disconnect <name>" (_proposed: owner to confirm_) | no           | confirm (destructive)              | fixed                                                                      |
| Settings | Passkey: Remove                             | grey "Remove", dialog "Remove"                                     | destructive "Remove"; ConfirmSheet button "Remove passkey <name>" (_proposed: owner to confirm_) | no           | confirm (destructive)              | fixed                                                                      |
| Settings | Create agent token, Create token, Copy      | as is                                                              | —                                                                                                | yes (revoke) | —                                  | no change needed                                                           |
| Settings | Agent token: Expires                        | (none: never)                                                      | Never, After 30 days, After 90 days, After a year (the iPhone app's; default Never)              | yes (revoke) | preview (the token list's day)     | fixed: parity P2 (owner, 4 Dec)                                            |
| Settings | Add a passkey                               | Add a passkey                                                      | —                                                                                                | yes (remove) | —                                  | no change needed                                                           |
| Settings | Sign out                                    | Sign out                                                           | —                                                                                                | yes          | —                                  | no change needed                                                           |
| Settings | Start over (danger zone)                    | Start over; ConfirmSheet button "Delete everything and start over" | —                                                                                                | no           | confirm, destructive, typed phrase | fixed by the reset stream: `ConfirmSheet`, destructive, typed "start over" |
| Settings | Track from                                  | Start counting from (date), Count from <date>                      | —                                                                                                | yes          | edit                               | fixed by the track-from stream: `DatePicker`, any day up to today          |

A connected app's button used to be named "Revoke <name>" while it read "Disconnect". It is now "Disconnect <name>" on the row, in the sheet and in the toast, so the flow uses one verb. The e2e helper only revokes agent tokens, whose names are unchanged.

## Settings → Devices and the Shortcut guide (devices stream)

| Screen   | Action                                               | Current label        | New label                                                              | Reversible?                                                                                                                                                                                                                 | Safeguard                                                                                                   | Status                                                                    |
| -------- | ---------------------------------------------------- | -------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Devices  | Connect your iPhone (section header)                 | grey text link       | accent with chevron: `ChevronLink`                                     | yes (nav)                                                                                                                                                                                                                   | —                                                                                                           | fixed (devices stream)                                                    |
| Devices  | Device: Revoke                                       | grey "Revoke"        | destructive "Revoke", ConfirmSheet (through the shared `RevokeButton`) | no                                                                                                                                                                                                                          | confirm (destructive)                                                                                       | fixed in the shared component; the section itself is the devices stream's |
| Devices  | Add device, Create device token, Set up the Shortcut | as is                | —                                                                      | yes (revoke)                                                                                                                                                                                                                | —                                                                                                           | owned by another stream (devices)                                         |
| Shortcut | This iPhone (device choice)                          | native select        | — (nett Select through the `NativeSelect` adapter, D-054)              | yes                                                                                                                                                                                                                         | —                                                                                                           | fixed without editing their files; they can move to `Select`              |
| Shortcut | Add the nett Shortcut                                | as is                | —                                                                      | no when it re-issues: opened from Settings → Set up the Shortcut for a device nothing has used, it gives that device a new token and the one Settings showed stops working (D-056); yes (revoke) when it makes a new device | the inline statement on step 1: "…and copies a new token for it, replacing the one shown when you added it" | fixed (devices stream); owner to confirm: should the re-issue ask first?  |
| Shortcut | Open the shortcut, Set it up manually, Send a test   | as is                | —                                                                      | n/a                                                                                                                                                                                                                         | —                                                                                                           | owned by another stream (devices)                                         |
| Shortcut | Back to Settings                                     | Settings (back link) | —                                                                      | yes (nav)                                                                                                                                                                                                                   | —                                                                                                           | owned by another stream (devices)                                         |

## Onboarding, sign-in, consent, errors

| Screen     | Action                                                                                                   | Current label          | New label | Reversible?                 | Safeguard            | Status                                                                                       |
| ---------- | -------------------------------------------------------------------------------------------------------- | ---------------------- | --------- | --------------------------- | -------------------- | -------------------------------------------------------------------------------------------- |
| Onboarding | Bank or wallet choice                                                                                    | nett picker            | —         | yes                         | —                    | no change needed                                                                             |
| Onboarding | Add account, Save account                                                                                | as is                  | —         | edit                        | preview              | question: with the form open, "Save account" and "Continue" are both filled (see the report) |
| Onboarding | Continue, Finish                                                                                         | as is                  | —         | yes                         | —                    | no change needed                                                                             |
| Onboarding | Skip this step                                                                                           | ghost link button      | —         | yes (nav)                   | —                    | question: secondary button or chevron link (see the report)                                  |
| Onboarding | Finish setup later                                                                                       | quiet text button (P5) | —         | yes (resume from Home)      | —                    | question: it writes, but reads as text (see the report)                                      |
| Sign-in    | Sign in, Send a new code, Use a different email, I have a code, Sign in with a passkey, Explore the demo | as is                  | —         | n/a                         | —                    | owned by another stream (auth)                                                               |
| Sign-in    | Add a passkey, Not now (after sign-in)                                                                   | as is                  | —         | yes                         | —                    | owned by another stream (auth)                                                               |
| Consent    | Approve, Deny                                                                                            | as is                  | —         | yes (Settings → Disconnect) | preview (the scopes) | no change needed; the owner may want "Allow <app>" / "Don't allow"                           |
| Errors     | Try again, Back to Home, Back to Import                                                                  | as is                  | —         | yes                         | —                    | no change needed                                                                             |

## Gaps that need the engine

Each is a write with a preview but no Undo. Offering Undo needs a server action that does not exist yet.

- **Answering a question.** Undo removes only the rule an answer created; the answer itself stays filed. A plain answer (no rule) has no Undo at all and shows View. Undoing the answer needs a "reopen question" action.
- **Add payment** (Fast add). Undo needs a "void my own entry" action, the same as voiding it from the timeline.
- **Record settlement** (People). Undo needs a "delete settlement" action.

Until then these rely on their preview: the card, the parsed amount or the settlement amount is on screen before the tap.

## Summary

87 rows:

- **Fixed in this run:** 44. This includes the shared `RevokeButton`, which the devices section uses, and the Shortcut guide's device choice, fixed through the adapter. The devices stream fixed Connect your iPhone and Add the nett Shortcut afterwards.
- **No change needed:** 31.
- **Owned by another stream:** 7.
  - **devices:** its add and token buttons, the Shortcut guide's other buttons, the back link.
  - **auth:** sign-in and the passkey prompt.
  - **reset:** Start over, since moved onto the `ConfirmSheet` (D-057).
  - **track-from:** Track from, since moved onto the `DatePicker` (D-057).
- **Need the engine:** 3 gaps (listed above); two rows are marked as gaps, and the third, plain answers, sits in a fixed row.
- **Questions for the owner:** 4 (onboarding; devices: should the re-issue ask first?).
