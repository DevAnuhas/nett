# App Store listing: drafts

Everything a person reads in the store is the owner's to approve. These are working drafts (proposed: owner to confirm). Limits are App Store Connect's. Nothing here states a price: the price is set in App Store Connect and shown by the store.

## 1. App information

| Field              | Draft                                                                                | Limit / note                        |
| ------------------ | ------------------------------------------------------------------------------------ | ----------------------------------- |
| Name               | Nett Savings                                                                         | 30 (D-171). The icon says "Nett"    |
| Subtitle           | Safe to spend, to the cent                                                           | 30                                  |
| Primary language   | English (U.K.)                                                                       |                                     |
| Category           | Finance                                                                              |                                     |
| Privacy Policy URL | https://nettsavings.com/privacy                                                      | required                            |
| Support URL        | https://nettsavings.com/support                                                      | required, real contact details      |
| Marketing URL      | https://nettsavings.com                                                              |                                     |
| Copyright          | `[YEAR] [RIGHTS HOLDER]`                                                             | for the lawyer: the product's owner |
| Availability       | Sri Lanka only                                                                       | D-175                               |
| Licence agreement  | Apple's standard EULA, with Nett's terms linked from the paywall and the description | 3.1.2                               |

### Promotional text (170)

Know what you can safely spend today. Nett reads your bank texts and statements and keeps every balance right to the cent.

### Description (4,000)

Nett tells you how much you can safely spend today, and keeps your money right to the cent.

Add the banks and wallets you use, your payday and what you pay every month. Nett works out what is safe to spend each day until your next salary, and updates it as you spend.

Every balance is checked. Bank texts arrive as you spend; statements confirm them. When a statement and Nett disagree by even one cent, Nett holds the import and shows you why, instead of guessing.

- Safe to spend: a daily figure from your salary, your bills and your savings
- Bank texts and statements: purchases arrive as you spend, statements check every one
- Questions instead of guesses: when Nett is not sure, it asks once and remembers your answer
- People and shared bills: who owes whom, settled when the money arrives
- Your own AI assistant: connect it through MCP and ask about your money in your own words
- Private by design: your data is yours; delete your account and everything goes

Nett is independent and not affiliated with any bank.

A subscription unlocks Nett after a 14-day free trial. Payment is charged to your Apple Account when the trial ends, and the subscription renews monthly unless you turn renewal off at least 24 hours before the end of the period, in your Apple Account settings. Terms: https://nettsavings.com/terms. Privacy: https://nettsavings.com/privacy.

### Keywords (100 bytes, comma-separated, no spaces after commas)

`budget,spending,expense,tracker,bank,sms,statement,ledger,salary,payday,savings,lkr,sri lanka`

### Subscription (set by `scripts/appstore/setup.ts`)

| Field              | Draft                            | Limit              |
| ------------------ | -------------------------------- | ------------------ |
| Group display name | Nett                             | 30                 |
| Display name       | Nett                             | 2–30               |
| Description        | All of Nett, renewed every month | 45                 |
| Product id         | `com.nettsavings.app.monthly`    |                    |
| Duration           | 1 month                          |                    |
| Introductory offer | Free, 2 weeks (14 days)          | set with the price |

## 2. App Review information (D-174)

Pending: Sign in with Apple, the paywall, Restore Purchases and Manage subscription are not in the app yet; these notes describe them as they will ship, and are checked against the build before submission.

- **Sign-in:** none needed for the tour. On the first screen, **Explore the demo** opens a populated workspace with invented data, no account.
- **To test the subscription:** on the first screen, follow **See what I can spend** through the steps, then **Continue with Apple**. That makes a fresh account; the next screen offers the 14-day free trial, bought with the reviewer's sandbox account. Restore Purchases and Manage subscription are in Settings › Subscription.
- **Account deletion:** Settings › Delete account, confirmed by typing "delete my account". It deletes the account and signs the person out of Sign in with Apple.
- **Bank texts:** reading bank SMS needs a Shortcut on the person's own phone and a Sri Lankan bank account, so the demo workspace shows what it produces.
- **Contact:** `[REVIEW CONTACT NAME]`, `[REVIEW CONTACT EMAIL]`, `[REVIEW CONTACT PHONE, +94…]`.

## 3. App Privacy (data types the app collects)

From what the app and its server actually do. Nothing is used for tracking, and nothing is shared with data brokers. Every type below is **linked to the person** (it belongs to their account).

| Data type (Apple's name)               | What Nett collects                                                            | Purposes                                                |
| -------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------- |
| Contact Info › Email Address           | The account's address; news email for those who keep it on                    | App Functionality; Developer's Advertising or Marketing |
| Contact Info › Name                    | From Google sign-in, or Apple's on the first sign-in, if the person shares it | App Functionality                                       |
| Financial Info › Other Financial Info  | Balances, transactions, statements, payday, salary, bills you enter           | App Functionality                                       |
| Financial Info › Purchase History      | The subscription's state, through RevenueCat                                  | App Functionality                                       |
| User Content › Emails or Text Messages | The bank alert texts the person sends to Nett                                 | App Functionality                                       |
| User Content › Photos or Videos        | Receipt photos the person attaches                                            | App Functionality                                       |
| User Content › Other User Content      | Statement files, notes, and what the person writes to explain a payment       | App Functionality                                       |
| Identifiers › User ID                  | The account id (also the only thing RevenueCat receives)                      | App Functionality                                       |

Not collected: location, contacts, browsing or search history, device identifiers for advertising, health, diagnostics or analytics SDKs.

AI: when AI is on, merchant names and the person's own words go to OpenAI to propose a category or read an explanation. That is collection for App Functionality under the types above, not tracking. The in-app disclosure wording waits for the owner's approval, and the learning switch stays off until then.

## 4. Age rating

Every content question: **None**. Unrestricted web access: **No** (the app opens only Nett's own pages and the guides). User-generated content shared with others: **No**. Messaging or chat between people: **No**. Gambling, contests, medical or health topics: **No**. Expected rating: 4+.

## 5. Screenshots

From the simulator on GitHub's runners, with the demo workspace's invented data only, at the sizes App Store Connect asks for on the day of submission (today: 1206×2622 for the required iPhone size, plus 1320×2868). The paywall's review screenshot comes from the same run.
