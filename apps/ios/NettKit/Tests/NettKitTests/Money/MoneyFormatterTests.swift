import Foundation
import Testing
@testable import NettKit

/// The vectors core's own `formatMoney` / `formatMoneyWhole` produced
/// (`apps/ios/scripts/export-money-vectors.ts`; CI runs it with `--check`).
private struct MoneyVectors: Decodable {
  struct Format: Decodable {
    let currency: String
    let minor: Int64
    let sign: String
    let code: Bool
    let expected: String

    init(from decoder: any Decoder) throws {
      var row = try decoder.unkeyedContainer()
      currency = try row.decode(String.self)
      minor = try row.decode(Int64.self)
      sign = try row.decode(String.self)
      code = try row.decode(Bool.self)
      expected = try row.decode(String.self)
    }
  }

  struct Whole: Decodable {
    let currency: String
    let minor: Int64
    let expected: String

    init(from decoder: any Decoder) throws {
      var row = try decoder.unkeyedContainer()
      currency = try row.decode(String.self)
      minor = try row.decode(Int64.self)
      expected = try row.decode(String.self)
    }
  }

  let formatColumns: [String]
  let format: [Format]
  let wholeColumns: [String]
  let whole: [Whole]

  static func load() throws -> MoneyVectors {
    let url = try #require(Bundle.module.url(forResource: "vectors", withExtension: "json", subdirectory: "Fixtures/money"))
    return try JSONDecoder().decode(MoneyVectors.self, from: Data(contentsOf: url))
  }
}

@Suite("MoneyFormatter equals core's formatMoney")
struct MoneyFormatterTests {
  @Test("every formatMoney vector: each currency, sign option and code option")
  func formatVectors() throws {
    let vectors = try MoneyVectors.load()
    #expect(vectors.formatColumns == ["currency", "minor", "sign", "code", "expected"])
    #expect(vectors.format.count > 1_000)
    #expect(Set(vectors.format.map(\.currency)).count == 21)
    for vector in vectors.format {
      let sign = try #require(MoneyFormatter.Sign(rawValue: vector.sign))
      let money = Money(minor: vector.minor, currency: vector.currency)
      #expect(MoneyFormatter.format(money, sign: sign, code: vector.code) == vector.expected, "\(vector.currency) \(vector.minor) \(vector.sign) \(vector.code)")
    }
  }

  @Test("every formatMoneyWhole vector: half away from zero at each exponent's boundaries")
  func wholeVectors() throws {
    let vectors = try MoneyVectors.load()
    #expect(vectors.wholeColumns == ["currency", "minor", "expected"])
    #expect(vectors.whole.count > 300)
    for vector in vectors.whole {
      #expect(MoneyFormatter.formatWhole(Money(minor: vector.minor, currency: vector.currency)) == vector.expected, "\(vector.currency) \(vector.minor)")
    }
  }

  @Test("the strings the screens use")
  func screenStrings() {
    let lkr = { (minor: Int64) in Money(minor: minor, currency: "LKR") }
    #expect(lkr(-85_000).formatted == "−Rs 850.00")
    #expect(MoneyFormatter.format(lkr(500_000), sign: .always) == "+Rs 5,000.00")
    #expect(lkr(1_840_000).formattedWhole == "Rs 18,400")
    #expect(Money(minor: 350, currency: "USD").formatted == "$3.50")
    #expect(MoneyFormatter.format(Money(minor: 350, currency: "USD"), code: true) == "USD 3.50")
    #expect(Money(minor: 1_234_567, currency: "KWD").formatted == "KWD 1,234.567")
    #expect(MoneyFormatter.minus.unicodeScalars.map(\.value) == [0x2212])
  }

  @Test("exponents and prefixes follow core's tables, with core's defaults")
  func tables() {
    #expect(MoneyFormatter.exponent("JPY") == 0 && MoneyFormatter.exponent("KWD") == 3)
    #expect(MoneyFormatter.exponent("XAF") == 2 && MoneyFormatter.exponent("LKR") == 2)
    #expect(MoneyFormatter.prefix("LKR") == "Rs " && MoneyFormatter.prefix("XAF") == "XAF ")
    #expect(MoneyFormatter.plain(minor: -123_456_789, currency: "LKR") == "1,234,567.89")
    #expect(MoneyFormatter.plain(minor: 5, currency: "KWD") == "0.005")
  }

  @Test("whole rounding never traps, even past the safe range")
  func roundingExtremes() {
    #expect(MoneyFormatter.roundedToWholeMajor(Money(minor: -49, currency: "LKR")).minor == 0)
    // ...807 rounds down at two decimals; at three it would round past Int64.max, so it clamps.
    #expect(MoneyFormatter.roundedToWholeMajor(Money(minor: Int64.max, currency: "LKR")).minor == 9_223_372_036_854_775_800)
    #expect(MoneyFormatter.roundedToWholeMajor(Money(minor: Int64.max, currency: "KWD")).minor == Int64.max)
    #expect(MoneyFormatter.roundedToWholeMajor(Money(minor: Int64.min, currency: "KWD")).minor == -Int64.max)
    #expect(MoneyFormatter.format(Money(minor: Int64.min, currency: "JPY")) == "−JPY 9,223,372,036,854,775,808")
  }
}

@Suite("Spoken money for VoiceOver")
struct SpokenMoneyTests {
  @Test(
    "amounts read as words with the currency's units",
    arguments: [
      (Money(minor: -85_050, currency: "LKR"), "minus 850 rupees and 50 cents"),
      (Money(minor: -85_000, currency: "LKR"), "minus 850 rupees"),
      (Money(minor: 100, currency: "LKR"), "1 rupee"),
      (Money(minor: 101, currency: "LKR"), "1 rupee and 1 cent"),
      (Money(minor: 50, currency: "LKR"), "50 cents"),
      (Money(minor: 0, currency: "LKR"), "0 rupees"),
      (Money(minor: 1_840_000, currency: "LKR"), "18,400 rupees"),
      (Money(minor: 350, currency: "USD"), "3 dollars and 50 cents"),
      (Money(minor: 1, currency: "GBP"), "1 penny"),
      (Money(minor: 205, currency: "GBP"), "2 pounds and 5 pence"),
      (Money(minor: 1_500, currency: "JPY"), "1,500 yen"),
      (Money(minor: 1_005, currency: "KWD"), "1 Kuwaiti dinar and 5 fils"),
      (Money(minor: -1_250, currency: "XAF"), "minus 12.50 XAF"),
    ])
  func words(money: Money, expected: String) {
    #expect(money.spokenDescription == expected)
  }

  @Test("sign options match formatMoney's")
  func signs() {
    let money = Money(minor: 500_000, currency: "LKR")
    #expect(MoneyFormatter.spokenDescription(money, sign: .always) == "plus 5,000 rupees")
    #expect(MoneyFormatter.spokenDescription(money.negated, sign: .never) == "5,000 rupees")
    #expect(MoneyFormatter.spokenDescription(.zero("LKR"), sign: .always) == "0 rupees")
  }
}

@Suite("Money: amounts inside sentences, spoken")
struct SpeakingAmountsTests {
  @Test(
    "every amount the formatter writes becomes words; the rest of the sentence stays",
    arguments: [
      ("Add Rs 850.00 spend", "Add 850 rupees spend"),
      ("Record Rs 4,500.00 counted", "Record 4,500 rupees counted"),
      ("Over by Rs 1,200", "Over by 1,200 rupees"),
      ("Rs 18,400 left this cycle · 12 days", "18,400 rupees left this cycle · 12 days"),
      ("SAMPLE CAFE · 12 times · Rs 14,200.50", "SAMPLE CAFE · 12 times · 14,200 rupees and 50 cents"),
      ("Moved −Rs 850.50 back", "Moved minus 850 rupees and 50 cents back"),
      ("Got +Rs 5,000.00", "Got plus 5,000 rupees"),
      ("Paid $3.50 and €1.00", "Paid 3 dollars and 50 cents and 1 euro"),
      ("Paid A$2.00", "Paid 2 Australian dollars"),
      ("Paid USD 3.50", "Paid 3 dollars and 50 cents"),
      ("Paid ¥ nothing", "Paid ¥ nothing"),
      ("File 12 as Groceries", "File 12 as Groceries"),
      ("Set SAMPLE MMF to Rs 35.4554 a unit", "Set SAMPLE MMF to Rs 35.4554 a unit"),
      ("Rs 1,234.5 is not ours", "Rs 1,234.5 is not ours"),
      ("ATM 24 hours", "ATM 24 hours"),
      ("Filed for Rs 850.00.", "Filed for 850 rupees."),
      ("", ""),
    ])
  func speaks(text: String, expected: String) {
    #expect(MoneyFormatter.speakingAmounts(in: text) == expected)
  }

  @Test("what it reads back is exactly what format wrote", arguments: [Int64(0), 1, 99, 100, 85_050, -123_456_789, 9_007_199_254_740_991])
  func roundTrip(minor: Int64) {
    let money = Money(minor: minor, currency: "LKR")
    #expect(MoneyFormatter.speakingAmounts(in: "x \(MoneyFormatter.format(money)) y") == "x \(money.spokenDescription) y")
    let kwd = Money(minor: minor, currency: "KWD")
    #expect(MoneyFormatter.speakingAmounts(in: MoneyFormatter.format(kwd, code: true)) == kwd.spokenDescription)
  }
}
