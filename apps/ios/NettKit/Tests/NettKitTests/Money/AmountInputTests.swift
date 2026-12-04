import Testing
@testable import NettKit

@Suite("AmountInput keypad")
struct AmountInputTests {
  private func typed(_ keys: String, currency: String = "LKR") -> AmountInput {
    var input = AmountInput(currency: currency)
    for key in keys {
      switch key {
      case ".": input.press(.decimalPoint)
      case "<": input.press(.backspace)
      case "C": input.press(.clear)
      default: input.press(.digit(Int(String(key))!))
      }
    }
    return input
  }

  @Test(
    "key sequences produce minor units and the typed display",
    arguments: [
      ("", 0, "0"), ("8", 800, "8"), ("850", 85_000, "850"), ("850.5", 85_050, "850.5"),
      ("850.50", 85_050, "850.50"), ("1250.75", 125_075, "1,250.75"), (".5", 50, "0.5"),
      ("0.05", 5, "0.05"), ("007", 700, "7"), ("0", 0, "0"), ("00", 0, "0"), ("1000000", 100_000_000, "1,000,000"),
      ("12.", 1_200, "12."), ("12.345", 1_234, "12.34"), ("1..5", 150, "1.5"), ("85<", 800, "8"),
      ("8.5<", 800, "8."), ("8.5<<", 800, "8"), (".<", 0, "0"), ("123C4", 400, "4"),
    ])
  func sequences(keys: String, minor: Int64, display: String) {
    let input = typed(keys)
    #expect(input.minor == minor, "\(keys)")
    #expect(input.display == display, "\(keys)")
    #expect(input.money == Money(minor: minor, currency: "LKR"))
  }

  @Test("refused keys return false and change nothing")
  func refusals() {
    var input = typed("12.34")
    let before = input
    let thirdDecimal = input.press(.digit(5))
    let secondPoint = input.press(.decimalPoint)
    #expect(!thirdDecimal && !secondPoint)
    #expect(input == before)
    var empty = AmountInput(currency: "LKR")
    let backspace = empty.press(.backspace)
    let clear = empty.press(.clear)
    let ten = empty.press(.digit(10))
    let negative = empty.press(.digit(-1))
    #expect(!backspace && !clear && !ten && !negative && empty.isEmpty)
    var zero = typed("0")
    let secondZero = zero.press(.digit(0))
    #expect(!secondZero && zero.display == "0")
  }

  @Test("at most 12 digits in all, so the amount stays below 10^12 minor units")
  func digitLimit() {
    var input = typed("9999999999.99")
    #expect(input.minor == 999_999_999_999 && input.digitCount == 12)
    let thirteenth = input.press(.digit(9))
    #expect(!thirteenth)
    var integer = typed("999999999999")
    let more = integer.press(.digit(1))
    let point = integer.press(.decimalPoint)
    let fraction = integer.press(.digit(1))
    #expect(integer.digitCount == 12 && !more && point && !fraction)
    #expect(typed("0.5").digitCount == 1)
  }

  @Test("currencies without minor units refuse the decimal point; KWD takes three decimals")
  func exponents() {
    var yen = typed("1500", currency: "JPY")
    let point = yen.press(.decimalPoint)
    #expect(!point && yen.minor == 1_500 && yen.display == "1,500")
    let dinar = typed("1.0055", currency: "KWD")
    #expect(dinar.minor == 1_005 && dinar.display == "1.005")
  }

  @Test("backspace walks back through the fraction, the point, then the digits")
  func backspace() {
    var input = typed("10.25")
    let steps: [(Int64, String)] = [(1_020, "10.2"), (1_000, "10."), (1_000, "10"), (100, "1"), (0, "0")]
    for (minor, display) in steps {
      let accepted = input.press(.backspace)
      #expect(accepted && input.minor == minor && input.display == display)
    }
    #expect(input.isEmpty)
  }

  @Test("prefilling shows an amount without trailing fraction zeros")
  func prefill() {
    #expect(AmountInput(minor: 85_050, currency: "LKR").display == "850.5")
    #expect(AmountInput(minor: 85_000, currency: "LKR").display == "850")
    #expect(AmountInput(minor: 5, currency: "LKR").display == "0.05")
    #expect(AmountInput(minor: -125_000, currency: "LKR").minor == 125_000)
    #expect(AmountInput(minor: 0, currency: "LKR").isEmpty)
    #expect(AmountInput(minor: 1_500, currency: "JPY").display == "1,500")
    #expect(AmountInput(minor: 9_007_199_254_740_991, currency: "LKR").isEmpty)
    var edited = AmountInput(minor: 85_050, currency: "LKR")
    let typedFive = edited.press(.digit(5))
    #expect(typedFive && edited.minor == 85_055)
  }

  @Test(
    "pasted amounts in the shapes people copy",
    arguments: [
      ("Rs 1,250.50", 125_050), ("Rs. 1,250.50", 125_050), ("LKR 1,250", 125_000), ("1250.5", 125_050),
      ("1 250", 125_000), ("1\u{00A0}250.00", 125_000), ("12.500", 1_250), ("  850  ", 85_000),
      ("1,25,000", 12_500_000), (".5", 50), ("0", 0), ("1250 LKR", 125_000), ("rs1250", 125_000),
      ("9999999999.99", 999_999_999_999),
    ])
  func pasteAccepted(text: String, minor: Int64) {
    var input = AmountInput(currency: "LKR")
    let accepted = input.paste(text)
    #expect(accepted, "\(text)")
    #expect(input.minor == minor, "\(text)")
  }

  @Test(
    "pastes that are not a positive amount are refused and change nothing",
    arguments: [
      "", "Rs", "-850", "−850", "(1,000.00)", "12.345", "1,2,5", "1,2500", "12,50", "abc", "1.2.3", ".", "8 5 0",
      "1,250 000", "99999999999.99", "1e5", "Rs 1,250.50 refund", "$3.50", "USD 3.50", "3.50 €", "£12", "A$5",
    ])
  func pasteRefused(text: String) {
    var input = typed("42")
    let accepted = input.paste(text)
    #expect(!accepted, "\(text)")
    #expect(input == typed("42"))
  }

  @Test("a mark of the keypad's own currency is accepted: $ into dollars, € into euros")
  func pasteOwnMark() {
    var dollars = AmountInput(currency: "USD")
    let dollarsAccepted = dollars.paste("$3.50")
    #expect(dollarsAccepted && dollars.minor == 350)
    var euros = AmountInput(currency: "EUR")
    let eurosAccepted = euros.paste("3.50 €")
    #expect(eurosAccepted && euros.minor == 350)
    let rupeesIntoEuros = euros.paste("Rs 3.50")
    #expect(!rupeesIntoEuros, "another currency's mark")
    var aud = AmountInput(currency: "AUD")
    let audAccepted = aud.paste("A$5")
    #expect(audAccepted && aud.minor == 500)
    let plainDollar = aud.paste("$5")
    #expect(!plainDollar, "plain $ is US dollars")
  }

  @Test("pasting into JPY drops zero decimals and refuses real ones")
  func pasteYen() {
    var yen = AmountInput(currency: "JPY")
    let zeros = yen.paste("1,500.00")
    #expect(zeros && yen.minor == 1_500 && yen.display == "1,500")
    let realDecimals = yen.paste("1,500.50")
    #expect(!realDecimals && yen.minor == 1_500)
  }
}
