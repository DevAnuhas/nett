// The Count cash button of the Safe to spend widget (docs/ios/ARCHITECTURE.md §6). Compiled into
// the app and the widget extension. It opens nett and leaves `pending-route.json` = "cash-count";
// the app reads it once when it becomes active (`PendingRoute.take`) and opens the cash count.
import AppIntents
import Foundation
import NettKit

struct CountCashIntent: AppIntent {
  static let title: LocalizedStringResource = "Count cash"
  static let description = IntentDescription("Opens Nett on the cash count.")
  /// Opens the app (the iOS 26 replacement for `openAppWhenRun = true`).
  static let supportedModes: IntentModes = .foreground
  /// Only from the widget's button; not offered as a shortcut of its own.
  static let isDiscoverable = false

  func perform() async throws -> some IntentResult {
    if let directory = SharedContainer.url {
      try PendingRoute.save(PendingRoute.cashCount, directory: directory)
    }
    return .result()
  }
}

/// The App Group container this target is entitled to, from its Info.plist (`NettAppGroup`), or
/// nil when the entitlement is missing (a signing problem: never a private fallback directory,
/// the other target would never see the file).
enum SharedContainer {
  static var url: URL? {
    let configured = (Bundle.main.object(forInfoDictionaryKey: "NettAppGroup") as? String)?
      .trimmingCharacters(in: .whitespaces)
    let identifier = configured.flatMap { $0.isEmpty || $0.contains("$(") ? nil : $0 } ?? AppGroup.identifier
    return AppGroup.containerURL(identifier: identifier)
  }

  /// `nett://open/<path>` with the configured URL scheme (`NettURLScheme`).
  static func openURL(_ path: String) -> URL? {
    let configured = (Bundle.main.object(forInfoDictionaryKey: "NettURLScheme") as? String)?
      .trimmingCharacters(in: .whitespaces)
    let scheme = configured.flatMap { $0.isEmpty || $0.contains("$(") ? nil : $0 } ?? "nett"
    return URL(string: "\(scheme)://open/\(path)")
  }
}
