import Foundation
import Testing

@testable import NettKit

@Suite("Settings: Start over's typed phrase, by the web's rule")
struct TypedPhraseTests {
  /// The same cases the app API holds to the web's rule (packages/app-api/test/unit/workspace.test.ts).
  static let accepted = [
    "start over", "Start over", "  Start  Over ", "START OVER", "start over\n", "start\tover", "start\u{00A0}over",
    "start\u{2003}over",
  ]
  static let refused = ["start", "start over now", "startover", "start over.", "stärt over", "", "   "]

  @Test("case and spacing are forgiven", arguments: accepted)
  func accepts(_ typed: String) {
    #expect(TypedPhrase.matches(typed, "start over"))
  }

  @Test("the words must match", arguments: refused)
  func refuses(_ typed: String) {
    #expect(!TypedPhrase.matches(typed, "start over"))
  }

  @Test("an empty phrase never matches, so typing nothing cannot confirm")
  func emptyPhrase() {
    #expect(!TypedPhrase.matches("", ""))
    #expect(!TypedPhrase.matches("   ", " "))
  }
}
