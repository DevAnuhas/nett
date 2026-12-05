import Foundation
import Testing

@testable import NettKit

/// What VoiceOver and the card's menu say about a pre-selection and a remembered split: a caption
/// is read once, and an action is named by a verb (docs/ios/ACTIONS.md).
@Suite("Questions: a card’s words for VoiceOver and the menu")
@MainActor
struct QuestionCardWordsTests {
  @Test("the best guess says so; a caption isn't read again as the hint")
  func hint() {
    #expect(QuestionChoices.optionHint(isBestGuess: true, provenance: nil) == "Best guess")
    #expect(QuestionChoices.optionHint(isBestGuess: true, provenance: "Suggested") == "")
    #expect(QuestionChoices.optionHint(isBestGuess: false, provenance: nil) == "")
  }

  @Test("the menu and VoiceOver's actions name a remembered split with a verb, not with its heading")
  func menuVerb() throws {
    let source = try #require(
      try SwiftSource.files(in: ["Nett"]).first { $0.path == "Nett/Features/Questions/QuestionCards.swift" })
    #expect(source.matches(#"Button\(ExplainModel\.useRememberedAction\b"#).count == 1)
    #expect(source.matches(#"Button\(ExplainModel\.rememberedTitle\b"#).isEmpty, "a heading, not an action")
    #expect(ExplainModel.useRememberedAction.hasPrefix("Use "))
  }
}
