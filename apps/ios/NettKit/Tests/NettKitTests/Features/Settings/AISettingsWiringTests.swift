import Foundation
import Testing

@testable import NettKit

/// The AI screen's wiring (view code, read from the source as `SheetPolicyTests` does): it reads the
/// profile again when it appears, and builds its model when the AI fields first arrive.
@Suite("Settings: the AI screen keeps up with the server")
struct AISettingsWiringTests {
  @Test("reads the profile again on appearing, and builds the model when the fields first arrive")
  func wiring() throws {
    let screen = try #require(
      try SwiftSource.files(in: ["Nett"]).first { $0.path == "Nett/Features/Settings/AISettingsScreen.swift" })
    // Comments may be blanked out by SwiftSource: allow anything short between the two calls.
    #expect(screen.matches(#"\.task\(id: gate\.profile\?\.userId\) \{\s*await makeModel\(\)[\s\S]{0,160}?await gate\.reloadProfile\(\)"#).count == 1)
    #expect(screen.matches(#"if let model \{ model\.replace\(with: fresh\) \} else \{ Task \{ await makeModel\(\) \} \}"#).count == 1)
  }
}
