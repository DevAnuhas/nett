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

  /// The UI tests capture every screen the preview can open (NettUITests/ScreenTourTests.swift):
  /// a name added here and not there would never be looked at.
  @Test("the UI tests' screen tour covers exactly the preview's screens")
  func tourCoversEveryScreen() throws {
    let tour = try #require(try SwiftSource.files(in: ["NettUITests"]).first { $0.path == "NettUITests/ScreenTourTests.swift" })
    let list = try #require(tour.matches(#"static let screens = \[[^\]]*\]"#).first)
    let names = Set(tour.literals.filter { list.contains($0.lowerBound) }.map(tour.literal))
    #expect(names == Set(PreviewRoute.names.keys))
  }
}
