import Foundation
import Testing

@testable import NettKit

/// The app's wiring of the one-time AI notice and Something else's gate (view code, read from the
/// source as `SheetPolicyTests` does): the notice over the tabs and over setup, the words box
/// behind `ExplainAvailability`.
@Suite("Settings: where the AI notice and the words gate are wired")
struct AINoticeWiringTests {
  static func source(_ path: String) throws -> SwiftSource {
    try #require(try SwiftSource.files(in: ["Nett"]).first { $0.path == path }, "\(path) is gone")
  }

  @Test("the notice shows over the tabs and over setup's steps")
  func notice() throws {
    let root = try Self.source("Nett/App/ShellRoot.swift")
    #expect(root.matches(#"MainTabView\(\)\s*\.aiNotice\(\)"#).count == 1)
    #expect(root.matches(#"OnboardingScreen\(model: model\)\s*\.aiNotice\(\)"#).count == 1)
  }

  @Test("the host checks again when the splash ends and one turn after unlocking, and closing records Not now")
  func hostRechecks() throws {
    let host = try Self.source("Nett/Features/Settings/AINoticeHost.swift")
    #expect(host.matches(#"\.onChange\(of: shell\.splash\.isShowing\) \{ Task \{ await check\(\) \} \}"#).count == 1)
    #expect(host.matches(#"\.onChange\(of: shell\.hasPendingLink\) \{ Task \{ await check\(\) \} \}"#).count == 1)
    #expect(host.matches(#"\.onChange\(of: shell\.lock\.isLocked\)[\s\S]{0,200}?Task\.yield\(\)[\s\S]{0,40}?await check\(\)"#).count == 1)
    #expect(host.matches(#"onDismiss: \{[\s\S]{0,160}?gate\.closeNotice\(shown\)"#).count == 1)
    #expect(host.matches(#"AINoticeModel\.isBlocked\("#).count == 1)
  }

  @Test("Something else: the profile read on appearing, Agree hands the profile to the shell, closing records Not now")
  func explainWiring() throws {
    let section = try Self.source("Nett/Features/Questions/ExplainSection.swift")
    #expect(section.matches(#"\.task \{ await shell\.gate\.reloadProfile\(\) \}"#).count == 1)
    #expect(section.matches(#"AIDisclosureSheet\(model: sheet\) \{ saved in\s*Task \{ await shell\.gate\.updateAIProfile\(saved, session: agreement\.session\) \}"#).count == 1)
    #expect(section.matches(#"onDismiss: \{[\s\S]{0,120}?gate\.closeNotice\(shown\)"#).count == 1)
    #expect(section.matches(#"ExplainAvailability\.unavailableHeading"#).count == 1)
  }

  @Test("Something else's words box waits behind the person's AI state")
  func wordsGate() throws {
    let section = try Self.source("Nett/Features/Questions/ExplainSection.swift")
    #expect(section.matches(#"ExplainAvailability\.of\(shell\.gate\.profile\)"#).count == 1)
    #expect(section.matches(#"if let message = availability\.message"#).count == 1)
  }
}
