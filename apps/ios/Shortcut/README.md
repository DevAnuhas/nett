# The iOS 27 automation for Nett for iPhone

`nett-automation.unsigned.shortcut` is the automation the app's Text capture guide points to
(docs/ios/ARCHITECTURE.md §5, DECISIONS D6 a). On iOS 27 an automation is a shortcut whose first
line is its trigger, so this file is a whole automation:

1. **Trigger** (the root key `WFWorkflowTriggers`): "When I receive a message where Message
   contains ' '". The keys are exactly the v4 web Shortcut's (`messageTrigger` in
   `scripts/shortcut/workflow.ts` on `build/shortcut-ios27`; docs/shortcut.md "The trigger (iOS 27)").
2. **Save to Nett**, the app's App Intent (`SaveToNettIntent`), with **Message** = the trigger's
   message Content and **Sender** = its Sender. The intent filters on the phone (one-time codes and
   personal texts never leave it) and sends with this iPhone's device token from the Keychain: no
   token in the file, no import question.

## Make it

```sh
bun apps/ios/Shortcut/generate.ts           # writes the unsigned binary plist, then plutil -lint
bun apps/ios/Shortcut/generate.ts --check   # exits 1 when the committed file drifted
```

The bundle id, team and app name come from `apps/ios/Config/Identity.xcconfig`; change one there and
re-run. The output is deterministic.

## Owner steps (not done by builders)

1. Sign it once on a Mac: `shortcuts sign --mode anyone --input nett-automation.unsigned.shortcut
   --output nett-app-automation.shortcut`.
2. Serve the signed file at `https://nett-ledger.vercel.app/shortcuts/nett-app-automation.shortcut`
   (the path `AutomationGuide.shortcutURL` opens from Settings → Text capture → "Get the Nett
   automation"). That is a web change (`apps/web/public/shortcuts/`), main thread.
3. Bump nothing else: the trigger arrives switched off; the in-app guide turns it on.

## What cannot be verified without an iPhone with the app installed

- **The App Intent action's serialisation.** The action is written as exported shortcuts write
  App Intent actions (`<bundle id>.<intent type>` as the identifier, an `AppIntentDescriptor` with
  `TeamIdentifier`, `BundleIdentifier`, `Name`, `AppIntentIdentifier`,
  `ActionRequiresAppInstallation`, and the intent's parameter names). The key names exist in
  macOS 27.2's WorkflowKit, but only an import on a phone with the signed app shows the step as
  "Save to Nett" with its two fields filled.
- **The trigger.** Same as v4: Shortcuts on this Mac showed v4's trigger line on import; whether it
  runs is the Automation switch the guide turns on.
- **Signing proves nothing** about either (it signs malformed files too, see docs/shortcut.md).
- **Message without Content** (a manual run with no input): Save to Nett's Message is required, so
  Shortcuts asks for it. The automation always passes a message.
