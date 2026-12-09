import Foundation

/// The screen the synthetic preview opens on (`--nett-tab-preview --nett-preview-open <name>`,
/// debug builds only). A phone cannot be tapped from the Mac: a screen is opened by name, then
/// captured, so a change to it is looked at on a device before it is called done.
public enum PreviewRoute {
  public static let flag = "--nett-preview-open"

  /// Screens that need nothing else to show (no file, no step that cannot be undone), and the
  /// sample cash wallet's own screen.
  public static let names: [String: AppRoute] = [
    "home": .home, "timeline": .timeline, "questions": .questions(focus: nil), "more": .more,
    "accounts": .accounts, "import": .importList, "spending": .spending, "people": .people, "plan": .plan,
    "rules": .rules, "settings": .settings, "ai-settings": .aiSettings, "memory": .memory,
    "notifications": .notifications, "devices": .devices, "passkeys": .passkeys, "agents": .agents,
    "activity-log": .activityLog, "track-from": .trackFrom, "add": .add,
    "cash-wallet": .account(id: SampleData.Ids.cash), "add-account": .addAccount,
  ]

  /// The route named after the flag, if there is one.
  public static func route(arguments: [String]) -> AppRoute? {
    guard let flagIndex = arguments.firstIndex(of: flag), arguments.indices.contains(flagIndex + 1) else { return nil }
    return names[arguments[flagIndex + 1]]
  }

  /// The file the preview writes once its screen is open and has settled, so the screen tour
  /// (scripts/ci/ios-screens.sh) captures that screen and never iOS's launch screen. The script
  /// finds it as `<the app's data container>/tmp/nett-preview-ready`: keep the two in step.
  public static let readyMarkerName = "nett-preview-ready"

  /// Where the marker goes: the app's temporary directory (`tmp/` in its data container).
  public static var readyMarkerURL: URL {
    FileManager.default.temporaryDirectory.appendingPathComponent(readyMarkerName, isDirectory: false)
  }
}
