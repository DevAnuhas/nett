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

**The guard is the `testflight` environment, not the file.** A run started on another branch uses that branch's copy of the workflow, so what keeps the key safe is the environment's own settings, set on GitHub and checked on 10 Dec 2026:

| Setting               | Value                                                                                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployment branches   | Selected branches: `main` only (not "protected branches", which would take any branch a ruleset covers)                                                                                                          |
| Required reviewers    | The owner; every run waits for his approval before a job can read a secret. Agents act through the same GitHub account, so the rule is that no agent ever approves: the owner does, in GitHub, each time (D-179) |
| Administrators bypass | Off                                                                                                                                                                                                              |
| Secrets               | `ASC_KEY_P8`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, only here                                                                                                                                                           |

The workflow file on `main` adds what a test can hold it to (`ios-release-workflow.test.ts`), job by job:

- Started by hand (Actions → iOS release → Run workflow); no pull request or other trigger.
- One job, behind the environment and an `if` for `main` of this repository.
- **GitHub-hosted runners only:** the first step refuses anything else, so the key is never written to the disk of a self-hosted Mac that outlives the job (an extra layer; the environment's approval is what keeps the secrets from other jobs). The checkout keeps no git credentials.
- No `${{ }}` inside any script: inputs and secrets reach the shell only through `env`.
- The `.p8` is written to the runner's temp folder with `umask 077` and removed at the end, even when a step fails.
- **Build numbers** come from App Store Connect (one more than its highest, checked to be digits) and runs never overlap. A build appears in App Store Connect only after Apple has received it, so a run started right after another can pick the same number; Apple then refuses the upload, and a run a few minutes later succeeds.
- **The identity:** the run stops unless `Identity.xcconfig` names `com.nettsavings.app`, and the export's team comes from the same file. Until the app's identity moves (the domain and identity cutover), the release workflow refuses to run.
- **Export compliance:** the app declares `ITSAppUsesNonExemptEncryption = NO`, so builds skip the encryption questions.

**Signing** is automatic signing through the API key (`-allowProvisioningUpdates` with `-authenticationKey…`). What the first run checks, because none of it can be tried before the key exists:

- The key must be a **Team key with the Admin role**, so Xcode may create profiles and use the cloud-managed distribution certificate.
- The archive step signs for development first. On a fresh runner Xcode may create a development certificate through the API ("Created via API"), which emails the team's admins; those are cleaned up in the Developer portal now and then. If the team's certificate limit is near, that is the first thing to look at. Never force a distribution identity at archive time: that can mint a distribution certificate per run.
- If signing fails with `errSecInternalComponent`, the runner's login keychain was locked: the fix is a temporary keychain created and unlocked in the job.
- The App Group `group.com.nettsavings.app` is registered by Xcode for the three app ids on the first signed build.
- The exported build should carry `aps-environment` `production`. TestFlight builds use APNs production, so push to them needs the production APNs host on the server side (D-127 only sends to the sandbox today).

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
