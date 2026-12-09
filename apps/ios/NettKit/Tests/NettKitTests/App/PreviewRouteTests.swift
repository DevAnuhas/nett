import Foundation
import Testing

@testable import NettKit

/// The synthetic preview's opening screen (`--nett-preview-open <name>`, debug builds): a phone
/// cannot be tapped from the Mac, so a screen is opened by name and then captured.
@Suite("Shell: the preview's opening screen")
struct PreviewRouteTests {
  @Test("the name after the flag opens that screen")
  func named() {
    #expect(PreviewRoute.route(arguments: ["Nett", "--nett-tab-preview", "--nett-preview-open", "questions"]) == .questions(focus: nil))
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open", "settings"]) == .settings)
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open", "more"]) == .more)
  }

  @Test("every name opens a screen that needs nothing else to show")
  func everyName() {
    #expect(Set(PreviewRoute.names.keys) == [
      "home", "timeline", "questions", "more", "accounts", "import", "spending", "people", "plan", "rules", "settings",
      "ai-settings", "memory", "notifications", "devices", "passkeys", "agents", "activity-log", "track-from", "add",
      "cash-wallet", "add-account",
    ])
    #expect(PreviewRoute.names["cash-wallet"] == .account(id: SampleData.Ids.cash), "the sample cash wallet's own screen")
  }

  @Test("no flag, no name after it, or an unknown name opens nothing")
  func nothing() {
    #expect(PreviewRoute.route(arguments: ["Nett", "--nett-tab-preview"]) == nil)
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open"]) == nil)
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open", "delete-account"]) == nil)
    #expect(PreviewRoute.route(arguments: ["--nett-preview-open", "--nett-tab-preview"]) == nil)
    #expect(PreviewRoute.route(arguments: []) == nil)
  }

  /// scripts/ci/ios-screens.sh waits for `<data container>/tmp/nett-preview-ready` before each
  /// capture: a renamed or moved marker would fail every screen of the tour.
  @Test("the ready marker keeps its name and sits in the app's temporary directory")
  func readyMarker() throws {
    #expect(PreviewRoute.readyMarkerName == "nett-preview-ready")
    let url = PreviewRoute.readyMarkerURL
    #expect(url.lastPathComponent == PreviewRoute.readyMarkerName)
    #expect(url.deletingLastPathComponent().standardizedFileURL.path
      == FileManager.default.temporaryDirectory.standardizedFileURL.path)
    let script = try String(contentsOf: KitRepo.url("scripts/ci/ios-screens.sh"), encoding: .utf8)
    #expect(script.contains("/tmp/\(PreviewRoute.readyMarkerName)"), "the script waits for the same file")
  }

  /// The job captures every screen the preview can open (apps/ios/NettUITests/screens.txt, read by
  /// scripts/ci/ios-screens.sh): a name added here and not there would never be looked at.
  @Test("the screen tour covers exactly the preview's screens")
  func tourCoversEveryScreen() throws {
    let list = try String(contentsOf: KitRepo.url("apps/ios/NettUITests/screens.txt"), encoding: .utf8)
    let names = list.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty && !$0.hasPrefix("#") }
    #expect(names.count == Set(names).count, "no screen twice")
    #expect(Set(names) == Set(PreviewRoute.names.keys))
  }
}
