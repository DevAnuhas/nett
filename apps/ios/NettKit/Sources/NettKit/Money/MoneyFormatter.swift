import Foundation

/// Formats `Money` exactly like core's `formatMoney` / `formatMoneyWhole`
/// (packages/core/src/money.ts): proven by the vectors `apps/ios/scripts/export-money-vectors.ts`
/// exports from the real functions. Integer maths only; no locale (the web shows `Rs 1,250.00`
/// whatever the phone's region, and so does the app).
public enum MoneyFormatter {
  /// `formatMoney`'s `sign` option.
  public enum Sign: String, Sendable, CaseIterable {
    /// Minus only when negative.
    case auto
    /// `+` or minus (zero has neither).
    case always
    /// The absolute value.
    case never
  }

  /// Typographic minus (U+2212), as core's `MINUS`.
  public static let minus = "\u{2212}"

  /// Minor-unit exponents core knows; any other valid code has 2.
  private static let exponents: [String: Int] = [
    "LKR": 2, "USD": 2, "EUR": 2, "GBP": 2, "AUD": 2, "SGD": 2, "INR": 2, "CAD": 2, "CHF": 2, "AED": 2,
    "HKD": 2, "NZD": 2, "JPY": 0, "KRW": 0, "VND": 0, "IDR": 2, "KWD": 3, "BHD": 3, "OMR": 3, "JOD": 3,
  ]

  /// Display prefixes core knows; any other currency shows its code and a space.
  private static let symbols: [String: String] = [
    "LKR": "Rs ", "USD": "$", "EUR": "€", "GBP": "£", "INR": "₹", "AUD": "A$", "SGD": "S$",
  ]

  /// Digits after the decimal point: 2 for LKR, 0 for JPY, 3 for KWD. Core throws for a code that
  /// is not three upper-case letters; the server never sends one, so this falls back to 2.
  public static func exponent(_ currency: String) -> Int {
    exponents[currency] ?? 2
  }

  /// `Rs `, `$`, or the code and a space (`JPY `): core's `currencyPrefix`.
  public static func prefix(_ currency: String) -> String {
    symbols[currency] ?? "\(currency) "
  }

  /// `12,450.00`: no symbol, no sign (core's `formatPlain`).
  public static func plain(minor: Int64, currency: String) -> String {
    plain(magnitude: minor.magnitude, exponent: exponent(currency))
  }

  /// `Rs 12,450.00`, `−Rs 1,250.00`, `+Rs 5,000.00` (`.always`), `USD 3.50` (`code: true`).
  public static func format(_ money: Money, sign: Sign = .auto, code: Bool = false) -> String {
    let body = (code ? "\(money.currency) " : prefix(money.currency)) + plain(minor: money.minor, currency: money.currency)
    if sign == .never || money.minor == 0 { return body }
    if money.minor < 0 { return minus + body }
    return sign == .always ? "+" + body : body
  }

  /// The amount rounded to whole major units, half away from zero (core's `roundToWholeMajor`).
  /// Display only: never compute with it.
  public static func roundedToWholeMajor(_ money: Money) -> Money {
    let unit = power(10, exponent(money.currency))
    let magnitude = money.minor.magnitude
    let rest = magnitude % unit
    let rounded = magnitude - rest + (rest * 2 >= unit ? unit : 0)
    // Within Int64 for every amount core accepts (safe integers); clamps rather than traps beyond.
    let signed = rounded > UInt64(Int64.max) ? Int64.max : Int64(rounded)
    return Money(minor: money.minor < 0 && signed != 0 ? -signed : signed, currency: money.currency)
  }

  /// `Rs 146,493`, `−Rs 12,401`, `$4`: whole major units (core's `formatMoneyWhole`, D-039).
  public static func formatWhole(_ money: Money) -> String {
    let rounded = roundedToWholeMajor(money)
    let unit = power(10, exponent(money.currency))
    let body = prefix(money.currency) + grouped(rounded.minor.magnitude / unit)
    return rounded.minor < 0 ? minus + body : body
  }

  /// Words for VoiceOver: "minus 850 rupees and 50 cents", "1 dollar", "plus 5,000 rupees"
  /// (`.always`). Uses the currency's unit names where known, else the code ("12.50 XAF").
  public static func spokenDescription(_ money: Money, sign: Sign = .auto) -> String {
    let exp = exponent(money.currency)
    let unit = power(10, exp)
    let magnitude = money.minor.magnitude
    let major = magnitude / unit
    let minor = magnitude % unit
    var words: String
    if let names = unitNames[money.currency] {
      words = count(major, names.major, names.majorPlural)
      if minor != 0, let minorNames = names.minor {
        words = major == 0
          ? count(minor, minorNames.singular, minorNames.plural)
          : words + " and " + count(minor, minorNames.singular, minorNames.plural)
      }
    } else {
      words = plain(magnitude: magnitude, exponent: exp) + " " + money.currency
    }
    if sign == .never || money.minor == 0 { return words }
    if money.minor < 0 { return "minus " + words }
    return sign == .always ? "plus " + words : words
  }

  /// `text` with every amount this formatter wrote (`Rs 850.00`, `−Rs 1,250`, `+$3.50`,
  /// `USD 3.50`) replaced by its words, for VoiceOver: "Add Rs 850.00 spend" → "Add 850 rupees
  /// spend". Wording builders put amounts into sentences; this makes each sentence speak them as
  /// `MoneyText` does. Anything that is not exactly such an amount (a wrong number of decimals, an
  /// unknown code) is left as it is.
  public static func speakingAmounts(in text: String) -> String {
    var result = ""
    var cursor = text.startIndex
    for found in amounts(in: text) {
      result += text[cursor..<found.range.lowerBound]
      result += spokenDescription(found.money, sign: found.plus ? .always : .auto)
      cursor = found.range.upperBound
    }
    result += text[cursor...]
    return result
  }

  /// Where the amounts this formatter wrote sit in `text`, in order: the ones `speakingAmounts`
  /// reads out, and nothing else.
  static func amountRanges(in text: String) -> [Range<String.Index>] {
    amounts(in: text).map(\.range)
  }

  /// Every amount this formatter wrote in `text`, with where it sits: one reading rule for
  /// `speakingAmounts` and `amountRanges`.
  private static func amounts(in text: String) -> [(range: Range<String.Index>, money: Money, plus: Bool)] {
    guard !text.isEmpty else { return [] }
    let range = NSRange(text.startIndex..., in: text)
    return amountPattern.matches(in: text, range: range).compactMap { match in
      guard let whole = Range(match.range, in: text), let read = amount(match, in: text) else { return nil }
      return (whole, read.money, read.plus)
    }
  }

  /// Prefix → currency, for reading amounts back (the reverse of `symbols`, plus known codes).
  private static let prefixCurrencies: [String: String] = {
    var map: [String: String] = [:]
    for (code, symbol) in symbols { map[symbol] = code }
    for code in exponents.keys where map["\(code) "] == nil { map["\(code) "] = code }
    return map
  }()

  /// An optional sign, a known prefix (longest first, so `A$` wins over `$`), grouped digits and
  /// optional decimals.
  private static let amountPattern: NSRegularExpression = {
    let prefixes = prefixCurrencies.keys.sorted { $0.count > $1.count }.map(NSRegularExpression.escapedPattern(for:))
    let pattern =
      "(?<![\\p{L}\\p{N}])([\(minus)+-]?)(\(prefixes.joined(separator: "|")))(\\d{1,3}(?:,\\d{3})*|\\d+)(?:\\.(\\d+))?(?![\\d.,]\\d)"
    // Built from fixed strings only, so it always compiles (a test reads amounts through it).
    return try! NSRegularExpression(pattern: pattern)
  }()

  private static func amount(_ match: NSTextCheckingResult, in text: String) -> (money: Money, plus: Bool)? {
    func group(_ index: Int) -> String? {
      Range(match.range(at: index), in: text).map { String(text[$0]) }
    }
    guard let prefix = group(2), let currency = prefixCurrencies[prefix], let integerText = group(3) else {
      return nil
    }
    let exp = exponent(currency)
    let fraction = group(4) ?? ""
    guard fraction.isEmpty || fraction.count == exp,
      let integer = UInt64(integerText.replacingOccurrences(of: ",", with: "")),
      let fractionValue = fraction.isEmpty ? 0 : UInt64(fraction)
    else { return nil }
    let (scaled, overflow) = integer.multipliedReportingOverflow(by: power(10, exp))
    let (magnitude, overflowSum) = scaled.addingReportingOverflow(fractionValue)
    guard !overflow, !overflowSum, magnitude <= UInt64(Int64.max) else { return nil }
    let sign = group(1) ?? ""
    let negative = sign == minus || sign == "-"
    return (Money(minor: negative ? -Int64(magnitude) : Int64(magnitude), currency: currency), sign == "+")
  }

  // MARK: - Internals

  private struct UnitNames {
    let major: String
    let majorPlural: String
    let minor: (singular: String, plural: String)?
  }

  private static let unitNames: [String: UnitNames] = [
    "LKR": UnitNames(major: "rupee", majorPlural: "rupees", minor: ("cent", "cents")),
    "INR": UnitNames(major: "rupee", majorPlural: "rupees", minor: ("paisa", "paise")),
    "USD": UnitNames(major: "dollar", majorPlural: "dollars", minor: ("cent", "cents")),
    "AUD": UnitNames(major: "Australian dollar", majorPlural: "Australian dollars", minor: ("cent", "cents")),
    "SGD": UnitNames(major: "Singapore dollar", majorPlural: "Singapore dollars", minor: ("cent", "cents")),
    "CAD": UnitNames(major: "Canadian dollar", majorPlural: "Canadian dollars", minor: ("cent", "cents")),
    "HKD": UnitNames(major: "Hong Kong dollar", majorPlural: "Hong Kong dollars", minor: ("cent", "cents")),
    "NZD": UnitNames(major: "New Zealand dollar", majorPlural: "New Zealand dollars", minor: ("cent", "cents")),
    "EUR": UnitNames(major: "euro", majorPlural: "euros", minor: ("cent", "cents")),
    "GBP": UnitNames(major: "pound", majorPlural: "pounds", minor: ("penny", "pence")),
    "CHF": UnitNames(major: "Swiss franc", majorPlural: "Swiss francs", minor: ("centime", "centimes")),
    "AED": UnitNames(major: "dirham", majorPlural: "dirhams", minor: ("fils", "fils")),
    "IDR": UnitNames(major: "rupiah", majorPlural: "rupiah", minor: ("sen", "sen")),
    "JPY": UnitNames(major: "yen", majorPlural: "yen", minor: nil),
    "KRW": UnitNames(major: "won", majorPlural: "won", minor: nil),
    "VND": UnitNames(major: "dong", majorPlural: "dong", minor: nil),
    "KWD": UnitNames(major: "Kuwaiti dinar", majorPlural: "Kuwaiti dinars", minor: ("fils", "fils")),
    "BHD": UnitNames(major: "Bahraini dinar", majorPlural: "Bahraini dinars", minor: ("fils", "fils")),
    "JOD": UnitNames(major: "Jordanian dinar", majorPlural: "Jordanian dinars", minor: ("fils", "fils")),
    "OMR": UnitNames(major: "Omani rial", majorPlural: "Omani rials", minor: ("baisa", "baisa")),
  ]

  private static func count(_ value: UInt64, _ singular: String, _ plural: String) -> String {
    "\(grouped(value)) \(value == 1 ? singular : plural)"
  }

  private static func plain(magnitude: UInt64, exponent: Int) -> String {
    let unit = power(10, exponent)
    let integer = grouped(magnitude / unit)
    guard exponent > 0 else { return integer }
    let fraction = String(magnitude % unit)
    return integer + "." + String(repeating: "0", count: exponent - fraction.count) + fraction
  }

  /// `1234567` -> `1,234,567`.
  static func grouped(_ value: UInt64) -> String {
    let digits = Array(String(value))
    var result = ""
    for (index, digit) in digits.enumerated() {
      if index > 0, (digits.count - index) % 3 == 0 { result.append(",") }
      result.append(digit)
    }
    return result
  }

  static func power(_ base: UInt64, _ exponent: Int) -> UInt64 {
    var result: UInt64 = 1
    for _ in 0..<max(exponent, 0) { result *= base }
    return result
  }
}

extension Money {
  /// `Rs 1,250.00`: `MoneyFormatter.format(self)`.
  public var formatted: String { MoneyFormatter.format(self) }

  /// `Rs 1,250`: `MoneyFormatter.formatWhole(self)`.
  public var formattedWhole: String { MoneyFormatter.formatWhole(self) }

  /// "minus 850 rupees and 50 cents": `MoneyFormatter.spokenDescription(self)`.
  public var spokenDescription: String { MoneyFormatter.spokenDescription(self) }
}
