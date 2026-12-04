// The app's App Shortcuts (§5): Save to nett by voice or from Spotlight and the Shortcuts app.
// The only AppShortcutsProvider in the app (Count cash is not offered as a shortcut).
import AppIntents

struct NettAppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: SaveToNettIntent(),
      phrases: [
        "Save to \(.applicationName)",
        "Send text to \(.applicationName)",
      ],
      shortTitle: "Save to Nett",
      systemImageName: "message.badge.filled.fill")
  }
}
