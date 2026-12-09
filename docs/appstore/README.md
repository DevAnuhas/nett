# The App Store and TestFlight

How the iPhone app reaches TestFlight and the App Store record, and who does what. The store texts, review notes and App Privacy answers are drafts in [listing.md](listing.md). Identifiers: [domains.md §4](../domains.md#4-the-iphone-apps-identifiers). Decisions: D-171..D-175, D-179.

## 1. What runs where

| Step                                                                | Who or what                             | How                                                                   |
| ------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------- |
| Bundle ids and capabilities                                         | `scripts/appstore/setup.ts`             | App Store Connect API, idempotent                                     |
| The app record                                                      | A person on App Store Connect's website | Apps → + → New App (no API exists for it)                             |
| Subscription group, product, its texts, Sri Lanka-only availability | `scripts/appstore/setup.ts`             | App Store Connect API, after the app record exists                    |
| Internal TestFlight group                                           | `scripts/appstore/setup.ts`             | App Store Connect API                                                 |
| Price and the 14-day free trial                                     | The owner, on the website               | The subscription's price screen; the trial is an introductory offer   |
| The app's availability, age rating, App Privacy, review screenshot  | A person, on the website                | Answers drafted in [listing.md](listing.md)                           |
| Build, sign, upload                                                 | `.github/workflows/ios-release.yml`     | Started by hand from `main`, approved in the `testflight` environment |
| Installing a TestFlight build                                       | The tester, in the TestFlight app       | Internal testers are App Store Connect users; no Beta App Review      |
| Submitting for review                                               | The owner                               | Never automated                                                       |

## 2. The release workflow

- **Started by hand** (Actions → iOS release → Run workflow) on `main`. It never runs for a pull request, a fork or any other event, and a test holds it to that (`ios-release-workflow.test.ts`).
- **The key lives in the `testflight` environment** (secrets `ASC_KEY_P8`, `ASC_KEY_ID`, `ASC_ISSUER_ID`). The environment accepts only protected branches and asks the owner to approve each run before the job can read a secret. The `.p8` is written to the runner's temp folder with `umask 077` and removed at the end, even when a step fails.
- **Build numbers** come from App Store Connect: one more than the highest build it has (`scripts/appstore/build-number.ts`), passed as `CURRENT_PROJECT_VERSION` so the app and both extensions share it. Runs never overlap (`concurrency`), so two runs cannot pick the same number.
- **Signing** is automatic signing through the API key (`-allowProvisioningUpdates` with `-authenticationKey…`): Xcode creates or reuses the profiles and the cloud-managed distribution certificate. No certificate or profile is stored in the repository or the secrets.
- **It refuses the old identity**: the run stops unless `Identity.xcconfig` names `com.nettsavings.app`.
- **Runner:** GitHub's `xcode-27` macOS runner, Xcode 27.2, the same as the `ios-build` check.
- **Export compliance:** the app declares `ITSAppUsesNonExemptEncryption = NO`, so builds skip the encryption questions.

First run, things to check (they cannot be tested before the key exists): that archiving with automatic signing needs no development certificate on the runner (if it does, archive with `CODE_SIGN_IDENTITY="Apple Distribution"`), and that the exported build carries `aps-environment` `production`. TestFlight builds use APNs production, so push to them needs the production APNs host on the server side (D-127 only sends to the sandbox today).

## 3. Running the setup script

```sh
# The key stays in a private file outside the repository (mode 600), never in it.
ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=<private folder>/asc.p8 bun scripts/appstore/setup.ts          # dry run
ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=<private folder>/asc.p8 bun scripts/appstore/setup.ts --apply  # makes it so
```

The dry run prints what it would create (`+`), what exists but differs (`~`, left alone: someone may have changed it on purpose), and what waits on a person (`!`). `--apply` creates, reads again and repeats until nothing is left. Everything it wants is in `scripts/appstore/config.ts`.

## 4. Who may do what in App Store Connect

| Only the Account Holder                                                                                                                                                                  | An Admin (the owner)                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sign the Paid Apps Agreement and the latest program agreement; approve a bank account an Admin entered; request App Store Connect API access (once); enrol in the Small Business Program | Create the app record, API keys and the In-App Purchase key; tax and bank details; App Privacy; age rating; subscriptions; TestFlight; submitting |

Until the Paid Apps Agreement is active (signed, with bank and tax details): sandbox purchases return no products, RevenueCat's offerings stay empty (for up to a day after it turns active), and the subscription cannot be submitted. Building, uploading to TestFlight and testing the paywall with Xcode's StoreKit configuration file are not blocked.
