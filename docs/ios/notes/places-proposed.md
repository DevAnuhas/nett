# Proposed in the build: Accounts, Cash count, Spending, People, Plan, Rules (ui-places)

Rows for "Proposed in the build" in `docs/ios/DECISIONS-FOR-OWNER.md`. Each is a choice the web
did not already make for the phone; the owner can overrule any of them.

| Where | Chosen (proposed) | Alternative |
| ----- | ----------------- | ----------- |
| Accounts list | Every money place (bank, card, cash, wallet, investment) in Home's two groups with Home's own rows, totals and "not in this total" note (`HomeAccounts.groups`, `HomeAccountRowView`), so both screens say the same; plus "Import a statement to see the balance" under SMS-only places | Mirror web Settings → Accounts exactly: bank accounts, cards and wallets only |
| Accounts list | Intro line "Bank accounts, cards, cash, wallets and investments. Open one to see how far it is verified." | No intro |
| Account detail (no web page) | Header: logo, bank, kind and number, the balance large (an investment's holdings value, D-038; "Includes estimates" when it does), Home's freshness chips, then "Verified to the cent up to 28 Nov", "Estimated since 30 Nov: 3 payments not on a statement yet", or "Known only from SMS: the figure is the movement since 3 Nov, not a balance." | Chips only, as on Home |
| Account detail | One primary button: "Import statement" for bank accounts and cards, "Count cash" for cash, none for wallets and investments | No primary; both as plain rows |
| Account detail | Archive confirmation: "Archive <name>?" + "It leaves Accounts and Home and stops counting toward Safe to spend. Its history stays in the Timeline. You can't bring it back from the app. nett only archives an account with nothing left in it." / "Archive <name>" / "Keep it" | Shorter text; an Unarchive endpoint and Undo instead |
| Account detail | Built-in places (the cash wallet) show no Archive (the server refuses it) | Show it and let the server refuse |
| Edit account | Fields: name, "Number shown" (can change, can't be emptied: the server keeps the old one), bank or wallet, "Counts toward Safe to spend" (bank, cash, wallet only; never cards, per the server) | Name only |
| Aliases | The API lists no aliases, so the detail shows "Number shown" and the aliases added on this screen, with "Add alias" offering the kinds the server allows for the place; label "Add card ending 1234" | Hide aliases until the API lists them |
| Add account | Primary "Add <name>" ("Add account" before a name) | The web's "Save account" |
| Add account | Kinds: Bank account / Credit card / Wallet (as the web); currency only for wallets (Rupees / US dollars); starting balance on its own keypad page, titled "Owed today" for a card, "None" when empty | Inline amount field; a currency for bank accounts too |
| Add account | Names over 60 characters: "Keep the name to 60 characters or fewer." | The web's generic invalid-input message |
| Bank picker | Pushed page in the sheet, search field always shown, rows "logo, full name, short code · badge", checkmark on the chosen one, "No bank matches “x”." when empty | A separate sheet over the sheet |
| Count cash | Before typing: "Count the notes and coins you have. nett compares them with what it expects."; equal: "Same as expected: nothing is posted, the count is saved."; "nett expects" above the keypad | The web's wording only after saving |
| Count cash | Undo: on closing the result, 8 s "Counted Rs 4,500.00 · Rs 500.00 untracked" → voids the transaction the count posted; the count itself stays in the history. Nothing offered when nothing was posted | No Undo (the live preview is enough) |
| Spending | "Day" added to Category / Merchant / Project (the API supports it); day rows read "Today", "Monday 30 Nov" | The web's three groupings |
| Spending | Period menu in the toolbar: This cycle / This month / Choose dates… (sheet with From and To, primary "Show 1–30 Nov") | Segmented control as on the web |
| Spending | Rows don't drill down (the web's don't). A Timeline filter route would allow it | Rows open the Timeline filtered (needs a route) |
| People | Sections "Owes you", "You owe", "All square"; a person owed both ways (two currencies) appears in both | One list as on the web |
| People | "Add <name>" for the add-person sheet | The web's "Save person" |
| Person (no web page; the web links "History" to the Timeline) | Balances per currency, "Last activity", recent shared transactions with "Show older"; primary "Settle up with <name>"; when square, a secondary "Record a payment with <name>" | Only the web's History link |
| Settle up | Button "Record Rs 2,000.00 from Ama" / "to Ama"; "Paid into / Paid from" lists places in the settled currency only (the server requires it), cash wallet first; date (up to today); optional note | The web's "Record settlement", no date or note |
| Settle up | Undo 8 s after the sheet closes: "Ama paid you Rs 2,000.00" → voids the settlement | No Undo |
| Plan | Income profiles, goals, projects and shared bills are editable (the web only adds them); "Add income"; project status Active / Done / Archived | Add only, as on the web |
| Plan | Save labels name the outcome: "Save Rs 50,000.00 each payday", "Save 20% of each payday", "Stop saving on payday", "Reserve Rs 25,000.00 each cycle", "Cap Groceries at Rs 40,000.00" | The web's "Save savings plan", "Save", "Save cap" |
| Plan | Savings refuses the same account on both sides: "Move the savings to a different account than the one it comes from." (the server doesn't check) | Let it through |
| Plan | "This payday" section when the cycle proposes savings: the sentence, primary "Move Rs 50,000.00 to Sampath savings", "Skip this payday", both behind a confirmation (neither can be undone in the app) | Only in Questions, as on the web |
| Plan | Removing a cap: swipe "Remove" or "Remove cap" in its sheet, Undo 8 s re-sets it | The web's Remove without Undo |
| Plan, holdings | Maturity chip "Matures in 180 days (2 Jun 2027)", "Matures today", "Matured (1 Dec)" | The web's "Matures in 180 days" |
| Rules | Undone rules in their own "Undone" section ("Undone 30 Oct"), muted | Hidden, as on the web |
| Rules | After an undo, a row with the server's count and "Go to Questions" | A toast only |
| Rules | One payment: "The transaction it filed goes back to Questions." (the web says "go back": a grammar slip there) | Keep the web's text |
| Dates on these screens | "Today" is the phone's calendar day in its time zone (only Home loads the profile's zone); rule dates are the local day of the instant (the web takes the UTC date) | Load the profile on every screen |
| Freshness chips | Home's `FreshnessChipView` everywhere (accent when verified, orange with a clock when stale), so Accounts, Plan and Home match | Owner-picked success / warning roles |
