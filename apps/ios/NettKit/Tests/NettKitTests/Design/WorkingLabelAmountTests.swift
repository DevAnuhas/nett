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

  /// From 120 pt the amount ("Rs 50,000.00", about 105 pt at 17 pt) fits a line: the label wraps
  /// between words as the kept-whole title does. Narrower, it stacks (`stacksAWideAmount`).
  @Test("wherever the amount fits a line, the label wraps as the kept-whole title does, never as the plain one")
  func wrapsAroundAmounts() throws {
    func label() -> some View { WorkingLabel(Self.title).font(.system(size: Self.size)) }
    // The label's own modifiers, in its order: monospaced digits on the view, the font from outside.
    func text(_ words: String) -> some View { Group { Text(words) }.monospacedDigit().font(.system(size: Self.size)) }
    var plainDiffers = false
    for width in stride(from: CGFloat(120), through: 240, by: 10) {
      let drawn = try Rendered(label(), width: width).size
      let kept = try Rendered(text(AmountDisplay.keepingAmountsWhole(Self.title)), width: width).size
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

  /// Review of #117, 10 Dec 2026: at the largest text Plan's "Move Rs 50,000.00 to Sampath savings"
  /// is wider in its amount than the button's line (about 310 pt of amount, 268 pt of line). In a
  /// fixed-width font at 53 pt, "move" ends near 127 pt; "move Rs" would reach about 223.
  @Test("an amount wider than the button's line goes on a line of its own, whole")
  func stacksAWideAmount() throws {
    let label = WorkingLabel("move Rs 50,000.00")
      .font(.system(size: 53, design: .monospaced))
      .foregroundStyle(Color.black)
      .background(Color.white)
    let lines = try Rendered(label, width: 268).darkLines()
    #expect(lines.count == 2, "\(lines)")
    #expect((lines.first?.right ?? 0) < 160, "\(lines)")
    #expect((lines.last?.right ?? 0) > 230, "the whole amount, shrunk to the line: \(lines)")
  }
}
