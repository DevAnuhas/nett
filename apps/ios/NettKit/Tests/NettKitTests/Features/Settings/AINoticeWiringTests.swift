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

  @Test("Something else's words box waits behind the person's AI state")
  func wordsGate() throws {
    let section = try Self.source("Nett/Features/Questions/ExplainSection.swift")
    #expect(section.matches(#"ExplainAvailability\.of\(shell\.gate\.profile\)"#).count == 1)
    #expect(section.matches(#"if let message = availability\.message"#).count == 1)
  }
}
