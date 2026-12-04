/// The amount keypad's state: digits typed so far turned into minor units with integer maths only
/// (docs/ios/ARCHITECTURE.md §9). Amounts are positive; the screen says which way the money goes.
///
/// Rules: at most `maxDigits` digits in all; no leading zeros ("05" is "5"); a decimal point only
/// for currencies with minor units, once; no more fraction digits than the currency has (2 for
/// LKR, 0 for JPY, 3 for KWD). A refused key returns false and changes nothing, so the view can
/// play a "not allowed" haptic.
public struct AmountInput: Hashable, Sendable {
  /// A keypad key.
  public enum Key: Hashable, Sendable {
    case digit(Int)
    case decimalPoint
    case backspace
    case clear
  }

  /// Keeps every amount below 10^12 minor units (Rs 9,999,999,999.99): far inside Int64 and
  /// JavaScript's safe integers.
  public static let maxDigits = 12

  public let currency: String
  /// Integer digits as typed, without leading zeros; "" before anything is typed, "0" for "0.5".
  public private(set) var integerDigits: String
  /// Nil until the decimal point is typed; then the fraction digits typed after it.
  public private(set) var fractionDigits: String?

  /// An empty keypad.
  public init(currency: String) {
    self.currency = currency
    integerDigits = ""
    fractionDigits = nil
  }

  /// A keypad prefilled with an amount (its absolute value), e.g. to edit a starting balance.
  /// Trailing fraction zeros are dropped: Rs 850.50 shows as "850.5", Rs 850.00 as "850".
  public init(minor: Int64, currency: String) {
    self.init(currency: currency)
    let exponent = MoneyFormatter.exponent(currency)
    let unit = MoneyFormatter.power(10, exponent)
    let magnitude = minor.magnitude
    guard magnitude > 0 else { return }
    integerDigits = magnitude / unit == 0 ? "0" : String(magnitude / unit)
    let fraction = magnitude % unit
    if fraction != 0 {
      let padded = String(repeating: "0", count: exponent - String(fraction).count) + String(fraction)
      fractionDigits = String(padded.reversed().drop { $0 == "0" }.reversed())
    }
    if digitCount > Self.maxDigits { self = AmountInput(currency: currency) }
  }

  /// The currency's minor-unit exponent.
  public var exponent: Int { MoneyFormatter.exponent(currency) }

  /// Nothing typed yet (the field shows a placeholder).
  public var isEmpty: Bool { integerDigits.isEmpty && fractionDigits == nil }

  /// The amount in minor units: "1250.5" in LKR is 125050.
  public var minor: Int64 {
    let unit = Int64(MoneyFormatter.power(10, exponent))
    let integer = Int64(integerDigits) ?? 0
    let fraction = fractionDigits ?? ""
    let padded = fraction + String(repeating: "0", count: max(exponent - fraction.count, 0))
    return integer * unit + (Int64(padded) ?? 0)
  }

  public var money: Money { Money(minor: minor, currency: currency) }

  /// What the field shows while typing: grouped integer digits and the fraction as typed
  /// ("1,250.5", "0.", "1,000"); "0" when empty.
  public var display: String {
    let integer = integerDigits.isEmpty ? "0" : MoneyFormatter.grouped(UInt64(integerDigits) ?? 0)
    guard let fraction = fractionDigits else { return integer }
    return integer + "." + fraction
  }

  /// Digits typed, not counting the "0" before a decimal point.
  public var digitCount: Int {
    (integerDigits == "0" ? 0 : integerDigits.count) + (fractionDigits?.count ?? 0)
  }

  /// Applies a key. Returns false (and changes nothing) when the key is not allowed now.
  @discardableResult
  public mutating func press(_ key: Key) -> Bool {
    switch key {
    case .digit(let digit):
      return typeDigit(digit)
    case .decimalPoint:
      guard exponent > 0, fractionDigits == nil else { return false }
      if integerDigits.isEmpty { integerDigits = "0" }
      fractionDigits = ""
      return true
    case .backspace:
      if let fraction = fractionDigits {
        fractionDigits = fraction.isEmpty ? nil : String(fraction.dropLast())
        if fractionDigits == nil, integerDigits == "0" { integerDigits = "" }
        return true
      }
      guard !integerDigits.isEmpty else { return false }
      integerDigits.removeLast()
      return true
    case .clear:
      guard !isEmpty else { return false }
      self = AmountInput(currency: currency)
      return true
    }
  }

  /// Replaces the amount with pasted text: "Rs 1,250.50", "1250.5", "1 250", "LKR 1,250",
  /// "$3.50", "1,25,000". Refuses (false, nothing changes) negatives, other text, too many
  /// decimals for the currency (trailing zeros are fine: "12.500" in LKR), or more than
  /// `maxDigits` digits.
  @discardableResult
  public mutating func paste(_ text: String) -> Bool {
    guard let parsed = Self.parse(text, currency: currency) else { return false }
    self = parsed
    return true
  }

  // MARK: - Internals

  private mutating func typeDigit(_ digit: Int) -> Bool {
    guard (0...9).contains(digit), digitCount < Self.maxDigits else { return false }
    let character = Character(String(digit))
    if var fraction = fractionDigits {
      guard fraction.count < exponent else { return false }
      fraction.append(character)
      fractionDigits = fraction
      return true
    }
    if integerDigits == "0" {
      // "0" then "5" is "5"; "0" then "0" stays "0".
      integerDigits = String(character)
      return digit != 0
    }
    if integerDigits.isEmpty, digit == 0 {
      integerDigits = "0"
      return true
    }
    integerDigits.append(character)
    return true
  }

  /// The typed amount in another currency: the same digits, or nothing when they don't fit it
  /// (`12.50` into yen). A form whose place changes currency keeps what was typed (Add, Receipt).
  public func moved(to currency: String) -> AmountInput {
    guard currency != self.currency else { return self }
    var moved = AmountInput(currency: currency)
    if !isEmpty, !moved.paste(display) { moved = AmountInput(currency: currency) }
    return moved
  }

  /// Currency marks a pasted amount may start or end with (case-insensitive), longest first, with
  /// the currencies each one can mean. A mark of another currency refuses the paste: `$3.50` is not
  /// Rs 3.50.
  private static let marks: [(mark: String, currencies: Set<String>)] = [
    ("rs.", ["LKR", "INR"]), ("rs", ["LKR", "INR"]), ("lkr", ["LKR"]), ("usd", ["USD"]), ("eur", ["EUR"]),
    ("gbp", ["GBP"]), ("inr", ["INR"]), ("a$", ["AUD"]), ("s$", ["SGD"]), ("$", ["USD"]), ("€", ["EUR"]),
    ("£", ["GBP"]), ("₹", ["INR"]),
  ]

  private static func parse(_ text: String, currency: String) -> AmountInput? {
    var body = Substring(text.lowercased()).trimmingSpaces()
    for (mark, currencies) in marks + [(currency.lowercased(), Set([currency]))] {
      if body.hasPrefix(mark) {
        guard currencies.contains(currency) else { return nil }
        body = body.dropFirst(mark.count).trimmingSpaces()
      }
      if body.hasSuffix(mark) {
        guard currencies.contains(currency) else { return nil }
        body = body.dropLast(mark.count).trimmingSpaces()
      }
    }
    guard !body.isEmpty else { return nil }

    let parts = body.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count <= 2, let integerPart = parts.first, let integer = groupedDigits(integerPart) else { return nil }
    var fraction = parts.count == 2 ? String(parts[1]) : nil
    if let digits = fraction {
      guard digits.allSatisfy(\.isASCIIDigit), !(integer.isEmpty && digits.isEmpty) else { return nil }
      let exponent = MoneyFormatter.exponent(currency)
      // Extra trailing zeros are harmless ("12.500"); other extra digits are not.
      let kept = String(digits.prefix(exponent))
      guard digits.dropFirst(exponent).allSatisfy({ $0 == "0" }) else { return nil }
      fraction = exponent == 0 ? nil : kept
    }

    var input = AmountInput(currency: currency)
    let trimmed = String(integer.drop { $0 == "0" })
    input.integerDigits = trimmed.isEmpty ? (integer.isEmpty && fraction == nil ? "" : "0") : trimmed
    input.fractionDigits = fraction
    guard input.digitCount <= maxDigits, !input.isEmpty else { return nil }
    return input
  }

  /// "1,250" / "1 250" / "1,25,000" / "1250" -> "1250"; nil for anything else. Groups after the
  /// first are 2 or 3 digits (Indian grouping) and the last is 3; one separator kind throughout.
  private static func groupedDigits(_ text: Substring) -> String? {
    if text.isEmpty { return "" }
    if text.allSatisfy(\.isASCIIDigit) { return String(text) }
    let separators: [Character] = [",", " ", "\u{00A0}", "\u{202F}", "\u{2009}"]
    guard let separator = text.first(where: { !$0.isASCIIDigit }), separators.contains(separator) else { return nil }
    let groups = text.split(separator: separator, omittingEmptySubsequences: false)
    guard
      let first = groups.first, let last = groups.last, groups.count >= 2,
      groups.allSatisfy({ $0.allSatisfy(\.isASCIIDigit) }),
      (1...3).contains(first.count), last.count == 3,
      groups.dropFirst().dropLast().allSatisfy({ $0.count == 2 || $0.count == 3 })
    else { return nil }
    return groups.joined()
  }
}

extension Character {
  fileprivate var isASCIIDigit: Bool { isASCII && isNumber }
}

extension Substring {
  /// Without leading and trailing spaces (regular, no-break, narrow, thin, tabs, newlines).
  fileprivate func trimmingSpaces() -> Substring {
    let spaces: Set<Character> = [" ", "\u{00A0}", "\u{202F}", "\u{2009}", "\t", "\n"]
    var result = self
    while let first = result.first, spaces.contains(first) { result = result.dropFirst() }
    while let last = result.last, spaces.contains(last) { result = result.dropLast() }
    return result
  }
}
