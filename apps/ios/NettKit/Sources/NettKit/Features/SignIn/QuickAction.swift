import Foundation

/// The Home Screen quick actions (long-press the app icon; owner, B2): "Add a spend" opens Add on
/// the Spend form, "Count cash" opens the cash count. They are static items in the app's
/// Info.plist (`UIApplicationShortcutItems`), each typed `<bundle id>.<rawValue>`. A chosen one
/// becomes a `DeepLink`, so it follows the rule every link follows: kept while signed out, in
/// setup, locked or under the splash, and opened once the tabs show (`LinkGate`).
public enum QuickAction: String, CaseIterable, Sendable {
  case addSpend = "add-spend"
  case countCash = "count-cash"

  /// The action for a shortcut item's type: only this app's own (`<bundle id>.add-spend`), exactly.
  public init?(type: String, bundleIdentifier: String) {
    let prefix = bundleIdentifier + "."
    guard !bundleIdentifier.isEmpty, type.hasPrefix(prefix) else { return nil }
    self.init(rawValue: String(type.dropFirst(prefix.count)))
  }

  /// The item's type in Info.plist (`$(PRODUCT_BUNDLE_IDENTIFIER).<rawValue>` once built).
  public func type(bundleIdentifier: String) -> String { "\(bundleIdentifier).\(rawValue)" }

  /// Where it goes.
  public var link: DeepLink {
    switch self {
    case .addSpend: .addSpend
    case .countCash: .cashCount
    }
  }
}

/// When a link (deep link, notification, widget, quick action) or an opened statement can open:
/// on the tabs, unlocked, with the launch splash gone. Until then the shell keeps the last one and
/// opens it then (docs/ios/ARCHITECTURE.md §10.1; proposed row "Deep links while signed out, in
/// setup or locked").
public enum LinkGate {
  public static func canOpen(phase: AppGateModel.Phase, isLocked: Bool, isSplashShowing: Bool) -> Bool {
    phase == .ready && !isLocked && !isSplashShowing
  }
}
