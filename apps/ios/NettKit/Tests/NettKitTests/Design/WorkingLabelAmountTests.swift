import SwiftUI
import Testing

@testable import NettKit

/// Owner, 9 Dec 2026: "amounts must never wrap", everywhere. A primary button's title can carry an
/// amount ("Move Rs 50,000.00 to Sample savings"); at large text or on a narrow phone it wrapped
/// between "Rs" and the digits. `WorkingLabel` (every `PrimaryButton`) now draws each amount whole,
/// as `AmountSentence` does, while VoiceOver keeps the title's own words. Synthetic names only.
@MainActor
@Suite("Design: a button's title never breaks inside an amount")
struct WorkingLabelAmountTests {
  static let title = "Move Rs 50,000.00 to Sample savings"
  static let size: CGFloat = 17

  @Test(
    "the title is drawn with each amount whole and every other space as written",
    arguments: [
      ("Move Rs 50,000.00 to Sample savings", "Move Rs\u{00A0}50,000.00 to Sample savings"),
      ("Record Rs 4,500.00 counted", "Record Rs\u{00A0}4,500.00 counted"),
      ("Add a passkey", "Add a passkey"),
      ("", ""),
    ])
  func shown(_ title: String, expected: String) {
    #expect(WorkingLabel.shown(title) == expected)
  }

  @Test("at every width the label wraps as the kept-whole title does, never as the plain one")
  func wrapsAroundAmounts() throws {
    func label() -> some View { WorkingLabel(Self.title).font(.system(size: Self.size)) }
    // The label's own modifiers, in its order: monospaced digits on the view, the font from outside.
    func text(_ words: String) -> some View { Group { Text(words) }.monospacedDigit().font(.system(size: Self.size)) }
    var plainDiffers = false
    for width in stride(from: CGFloat(60), through: 240, by: 10) {
      let drawn = try Rendered(label(), width: width).size
      let kept = try Rendered(text(WorkingLabel.shown(Self.title)), width: width).size
      let plain = try Rendered(text(Self.title), width: width).size
      #expect(drawn == kept, "width \(width)")
      if drawn != plain { plainDiffers = true }
    }
    #expect(plainDiffers, "the premise: some width breaks the plain title between Rs and its digits")
  }

  @Test("the working state keeps the kept-whole size: the button never changes size")
  func workingKeepsSize() throws {
    for width in [CGFloat(90), 140, 320] {
      let idle = try Rendered(WorkingLabel(Self.title).font(.system(size: Self.size)), width: width).size
      let working = try Rendered(
        WorkingLabel(Self.title).font(.system(size: Self.size)).buttonWork(.working), width: width
      ).size
      #expect(working == idle, "width \(width)")
    }
  }
}
