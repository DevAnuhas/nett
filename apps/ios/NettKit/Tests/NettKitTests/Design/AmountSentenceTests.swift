import SwiftUI
import Testing

@testable import NettKit

/// Review of #117, 10 Dec 2026: at the largest text on a 390 pt phone, Plan read "Payday savings:
/// move Rs" with "50,000.00" on the next line. A non-breaking space keeps an amount whole only
/// while the amount fits the line; an amount wider than the line now goes on a line of its own.
@Suite("Design: a sentence's amount is never split, even when it is wider than the line")
struct AmountSentencePiecesTests {
  @Test("a sentence is cut into its words and its amounts, in order")
  func pieces() {
    #expect(
      AmountDisplay.sentencePieces("Payday savings: move Rs 50,000.00 to Savings") == [
        .words("Payday savings: move "), .amount("Rs 50,000.00"), .words(" to Savings"),
      ])
    #expect(AmountDisplay.sentencePieces("−Rs 17,287.80 since 4 Dec") == [.amount("−Rs 17,287.80"), .words(" since 4 Dec")])
    #expect(
      AmountDisplay.sentencePieces("Of a Rs 20,000.00 cap and +$3.50") == [
        .words("Of a "), .amount("Rs 20,000.00"), .words(" cap and "), .amount("+$3.50"),
      ])
    // A whole figure is an amount (Home's "Rs 1,500"); a number with no currency is words.
    #expect(AmountDisplay.sentencePieces("Rs 1,500 a month") == [.amount("Rs 1,500"), .words(" a month")])
    #expect(AmountDisplay.sentencePieces("12.5 kg of rice") == [.words("12.5 kg of rice")])
    #expect(AmountDisplay.sentencePieces("No amounts here") == [.words("No amounts here")])
  }

  /// Review of #117, 10 Dec 2026: the text never breaks before ", . ? )", so a check of the digits
  /// alone let "Rs 10,000.00?" stay in a line it did not fit, and broke it at the "?".
  @Test("an amount keeps the punctuation it touches, up to the spaces around it")
  func punctuation() {
    #expect(
      AmountDisplay.sentencePieces("What was the other Rs 1,200.00?") == [
        .words("What was the other "), .amount("Rs 1,200.00?"),
      ])
    #expect(
      AmountDisplay.sentencePieces("Rs 250,000.00, around the 25th") == [
        .amount("Rs 250,000.00,"), .words(" around the 25th"),
      ])
    #expect(AmountDisplay.sentencePieces("Nett expects Rs 4,500.00.") == [.words("Nett expects "), .amount("Rs 4,500.00.")])
    #expect(AmountDisplay.sentencePieces("(Rs 5.00) today") == [.amount("(Rs 5.00)"), .words(" today")])
    #expect(AmountDisplay.sentencePieces("Rs 5.00/Rs 6.00 each") == [.amount("Rs 5.00/Rs 6.00"), .words(" each")], "touching amounts are one piece")
    #expect(AmountDisplay.sentencePieces("").isEmpty)
  }
}

/// Rendered in a fixed-width font, so each character's place is known: at 53 pt (the body size at
/// the largest text) a character is about 32 pt wide, and "Rs 50,000.00" alone (12 characters) is
/// wider than a 318 pt line (a 390 pt phone's card row).
@Suite("Design: a sentence stacks an amount wider than its line")
@MainActor
struct AmountSentenceLayoutTests {
  static func sentence(_ text: String, size: CGFloat) -> some View {
    AmountSentence(text)
      .font(.system(size: size, design: .monospaced))
      .foregroundStyle(Color.black)
      .background(Color.white)
  }

  @Test("an amount wider than the line goes on a line of its own, whole, never split after its currency")
  func stacks() throws {
    let lines = try Rendered(Self.sentence("move Rs 50,000.00", size: 53), width: 318).darkLines()
    #expect(lines.count == 2, "the words, then the amount: \(lines)")
    // "move" alone on the first line (4 characters, about 127 pt): "move Rs" would reach about 223.
    #expect((lines.first?.right ?? 0) < 160, "\(lines)")
    // The whole amount on the second, shrunk to the line rather than cut: it reaches across it.
    #expect((lines.last?.right ?? 0) > 280, "\(lines)")
  }

  @Test("an amount that fits the line stays inside the sentence")
  func inline() throws {
    let lines = try Rendered(Self.sentence("move Rs 50,000.00", size: 17), width: 318).darkLines()
    #expect(lines.count == 1, "\(lines)")
  }

  /// Review of #117, 10 Dec 2026: the sentence reported only its widest amount as its natural width,
  /// so a row deciding whether a name keeps 40% of the line (Spending's project rows) misjudged it.
  @Test("asked for its natural size, it is the sentence on one line, as a Text is")
  func naturalWidth() throws {
    let text = "Payday savings: move Rs 50,000.00 to Savings"
    let sentence = try Rendered(Self.sentence(text, size: 17))
    let line = try Rendered(
      Text(AmountDisplay.keepingAmountsWhole(text)).font(.system(size: 17, design: .monospaced)).monospacedDigit()
        .foregroundStyle(Color.black).background(Color.white))
    #expect(sentence.size == line.size)
  }

  @Test("a sentence without an amount is drawn as it was")
  func noAmount() throws {
    let plain = try Rendered(Self.sentence("Nothing to move today", size: 17), width: 318)
    let text = try Rendered(Text("Nothing to move today").font(.system(size: 17, design: .monospaced)).foregroundStyle(Color.black).background(Color.white), width: 318)
    #expect(plain.size == text.size)
  }
}
