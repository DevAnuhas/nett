import Foundation
import SwiftUI
import Testing

@testable import NettKit

/// Owner, 9 Dec 2026: "Amounts must never wrap." A lone amount is one line that shrinks rather than
/// wrap or lose digits; an amount inside a sentence is kept whole, so the sentence wraps around it.
/// Synthetic amounts only.
@MainActor
@Suite("Design: an amount is one line, and a sentence never breaks inside one")
struct AmountTextTests {
  static let red: UInt32 = 0xFF0000
  static let blue: UInt32 = 0x0000FF

  // MARK: Text

  @Test(
    "the figure: the web's formatting; whole units keep a plus only when asked",
    arguments: [
      (AmountCase(-85_000, .auto, whole: false), "−Rs 850.00"),
      (AmountCase(25_000_000, .always, whole: false), "+Rs 250,000.00"),
      (AmountCase(-1_234_567_890, .always, whole: false), "−Rs 12,345,678.90"),
      (AmountCase(-1_234_567_890, .never, whole: false), "Rs 12,345,678.90"),
      (AmountCase(1_840_049, .auto, whole: true), "Rs 18,400"),
      (AmountCase(1_840_050, .always, whole: true), "+Rs 18,401"),
      (AmountCase(-1_840_049, .always, whole: true), "−Rs 18,400"),
      (AmountCase(0, .always, whole: true), "Rs 0"),
      (AmountCase(350, .auto, whole: false, currency: "USD"), "$3.50"),
    ])
  func text(_ amount: AmountCase, expected: String) {
    #expect(AmountDisplay.text(amount.money, sign: amount.sign, whole: amount.whole) == expected)
  }

  // MARK: Sentences

  @Test(
    "a sentence keeps each amount whole and leaves every other space alone",
    arguments: [
      ("Of a Rs 20,000.00 cap", "Of a Rs\u{00A0}20,000.00 cap"),
      ("−Rs 17,287.80 since 4 Dec", "−Rs\u{00A0}17,287.80 since 4 Dec"),
      ("+Rs 5,000.00, USD 3.50 and JPY 500", "+Rs\u{00A0}5,000.00, USD\u{00A0}3.50 and JPY\u{00A0}500"),
      ("Rs 146,493 left · 24 days to 26 Dec", "Rs\u{00A0}146,493 left · 24 days to 26 Dec"),
      ("Budget Rs 150,000.00", "Budget Rs\u{00A0}150,000.00"),
      ("$3.50 and A$12.00 and €4.00", "$3.50 and A$12.00 and €4.00"),
      ("Rs and cents", "Rs and cents"),
      ("ABCD 12 and Hours 3", "ABCD 12 and Hours 3"),
      ("", ""),
    ])
  func sentence(_ text: String, expected: String) {
    #expect(AmountDisplay.keepingAmountsWhole(text) == expected)
    #expect(AmountDisplay.keepingAmountsWhole(expected) == expected, "already whole stays as it is")
  }

  @Test("every amount core formats (each currency, sign and code) is left with no space to break at")
  func everyVector() throws {
    let url = try #require(Bundle.module.url(forResource: "vectors", withExtension: "json", subdirectory: "Fixtures/money"))
    let object = try JSONSerialization.jsonObject(with: Data(contentsOf: url))
    let json = try #require(object as? [String: Any])
    let format = try #require(json["format"] as? [[Any]])
    let whole = try #require(json["whole"] as? [[Any]])
    let amounts = (format + whole).compactMap { $0.last as? String }
    #expect(amounts.count > 1_000)
    for amount in amounts {
      let kept = AmountDisplay.keepingAmountsWhole(amount)
      #expect(!kept.contains(" "), "\(amount)")
      #expect(AmountDisplay.keepingAmountsWhole("Of \(amount) a day") == "Of \(kept) a day", "\(amount)")
    }
  }

  // MARK: Rendered

  static func amount(_ money: Money) -> some View {
    AmountText(money).font(.system(size: 17)).foregroundStyle(Color(rgb: Self.red))
  }

  @Test("given half the room it needs, an amount shrinks on one line: no wrap, no lost digits")
  func shrinksOnOneLine() throws {
    let money = Money(minor: -1_234_567_890, currency: "LKR")
    let full = try Rendered(Self.amount(money).background(Color.white))
    let fullInk = try #require(full.ink(of: Self.red))
    let width = (full.size.width / 2).rounded()
    let narrow = try Rendered(Self.amount(money).frame(width: width).background(Color.white))
    let ink = try #require(narrow.ink(of: Self.red))
    #expect(ink.height < full.size.height, "one line")
    #expect(ink.width <= width)
    #expect(ink.height < fullInk.height, "smaller glyphs")
    // Shrunk, not cut: the same glyphs at a smaller size keep roughly the same shape. The system
    // font loosens its tracking at small sizes (optical sizing), so the shrunk line measures about
    // 10% wider for its height (CI, 9 Dec 2026: 10.67 vs 9.72). A truncated line would keep
    // full-height glyphs in half the width: about half the ratio.
    let ratio = ink.width / ink.height
    let whole = fullInk.width / fullInk.height
    #expect(abs(ratio - whole) / whole < 0.2, "every glyph, shrunk evenly: \(ratio) vs \(whole)")
  }

  @Test("a caller's own floor (the hero's, a widget's) stands: it never shrinks past it")
  func callersFloor() throws {
    let money = Money(minor: -1_234_567_890, currency: "LKR")
    let full = try #require(try Rendered(Self.amount(money).background(Color.white)).ink(of: Self.red))
    let width = (full.width / 2).rounded()
    let floored = try Rendered(Self.amount(money).minimumScaleFactor(0.9).frame(width: width).background(Color.white))
    let ink = try #require(floored.ink(of: Self.red))
    #expect(ink.height >= full.height * 0.85, "kept to 90%: \(ink.height) of \(full.height)")
  }

  @Test("an amount and its words share a line when they fit; else the words go under the whole amount")
  func phrase() throws {
    func make() -> some View {
      AmountPhrase("since 4 Dec") {
        AmountText(Money(minor: -1_728_780, currency: "LKR")).foregroundStyle(Color(rgb: Self.red))
      }
      .font(.system(size: 13))
      .foregroundStyle(Color(rgb: Self.blue))
      .background(Color.white)
    }
    let amount = try Rendered(
      AmountText(Money(minor: -1_728_780, currency: "LKR")).font(.system(size: 13)).foregroundStyle(Color(rgb: Self.red))
        .background(Color.white))
    let amountInk = try #require(amount.ink(of: Self.red))

    let wide = try Rendered(make(), width: 320)
    let wideAmount = try #require(wide.ink(of: Self.red))
    let wideWords = try #require(wide.ink(of: Self.blue))
    #expect(wideWords.minX > wideAmount.maxX && wideWords.minY < wideAmount.maxY, "one line")

    let narrow = try Rendered(make(), width: amount.size.width + 10)
    let narrowAmount = try #require(narrow.ink(of: Self.red))
    let narrowWords = try #require(narrow.ink(of: Self.blue))
    #expect(narrowWords.minY > narrowAmount.maxY, "the words under the amount")
    #expect(narrowAmount.height < amount.size.height, "the amount on one line")
    #expect(abs(narrowAmount.width - amountInk.width) <= NameAmountRowTests.inkTolerance, "whole, at full size")
  }
}

/// An amount and how to write it, for the parameterised text test.
struct AmountCase: Sendable, CustomTestStringConvertible {
  var money: Money
  var sign: MoneyFormatter.Sign
  var whole: Bool

  init(_ minor: Int64, _ sign: MoneyFormatter.Sign, whole: Bool, currency: String = "LKR") {
    money = Money(minor: minor, currency: currency)
    self.sign = sign
    self.whole = whole
  }

  var testDescription: String { "\(money.minor) \(money.currency) \(sign) whole: \(whole)" }
}
