import Foundation
import SwiftUI

/// How every amount on screen is written (owner, 9 Dec 2026: a Home row showed "Rs" on one line and
/// "580,546.36" on the next). An amount on its own is one line that never wraps; an amount inside a
/// sentence is kept whole, so the sentence wraps around it. Pure.
public enum AmountDisplay {
  /// How small a lone amount may shrink when even a line of its own is narrower than the figure
  /// (the largest accessibility text on a 320 pt phone). `NameAmountRow` stacks the amount under its
  /// name first; shrinking only ever replaces truncated digits ("Rs 12,345,6…") or a clipped figure.
  public static let lastResortScale: CGFloat = 0.25

  /// The amount as `MoneyText` shows it: `Rs 12,450.00`, `+Rs 5,000.00` (`.always`), or whole major
  /// units (`Rs 18,400`, D-039), which keep a plus only when `.always` asks for one.
  public static func text(_ money: Money, sign: MoneyFormatter.Sign = .auto, whole: Bool = false) -> String {
    guard whole else { return MoneyFormatter.format(money, sign: sign) }
    let body = MoneyFormatter.formatWhole(money)
    // The sign of what is drawn: an amount that rounds to 0 shows "Rs 0", never "+Rs 0".
    return sign == .always && MoneyFormatter.roundedToWholeMajor(money).minor > 0 ? "+\(body)" : body
  }

  /// What VoiceOver says for the figure `text` shows: the same amount, in words. A whole figure is
  /// spoken as it is drawn, rounded, with no cents: "Rs 14,201" is "14,201 rupees", never "14,200
  /// rupees and 50 cents" (review of #117, 10 Dec 2026). It is spoken with the minus it shows, and a
  /// plus only when `.always` asks for one, as `text` draws it.
  public static func spoken(_ money: Money, sign: MoneyFormatter.Sign = .auto, whole: Bool = false) -> String {
    guard whole else { return MoneyFormatter.spokenDescription(money, sign: sign) }
    let rounded = MoneyFormatter.roundedToWholeMajor(money)
    return MoneyFormatter.spokenDescription(rounded, sign: sign == .always && rounded.minor > 0 ? .always : .auto)
  }

  /// `text` with the space inside each amount made non-breaking (`Rs 1,250.00`, `JPY 500`), so a
  /// sentence ("Of a Rs 20,000.00 cap") breaks between its words, never between a currency and its
  /// digits. Everything else is left as it is. Display only: VoiceOver reads the original text.
  public static func keepingAmountsWhole(_ text: String) -> String {
    guard !text.isEmpty else { return text }
    let range = NSRange(text.startIndex..., in: text)
    return spacedPrefix.stringByReplacingMatches(in: text, range: range, withTemplate: "$1\(noBreakSpace)")
  }

  static let noBreakSpace = "\u{00A0}"

  /// The prefixes `MoneyFormatter` writes with a space before the digits: LKR's `Rs`, and any
  /// currency it shows by its code (`JPY 500`, `XAF 12.50`), at the start of a word. Every other
  /// prefix (`$`, `€`, `A$`) has no space to break at. A test runs every format vector through it.
  private static let spacedPrefix: NSRegularExpression = {
    let rupees = NSRegularExpression.escapedPattern(for: MoneyFormatter.prefix("LKR").trimmingCharacters(in: .whitespaces))
    // Built from fixed strings only, so it always compiles.
    return try! NSRegularExpression(pattern: "(?<![\\p{L}\\p{N}])(\(rupees)|[A-Z]{3}) (?=\\d)")
  }()
}

/// One amount as text: the web's formatting (`Rs 12,450.00`), monospaced digits, and always ONE
/// line. VoiceOver reads it in words. The app's `MoneyText` draws every amount through it (adding
/// the palette's money-in colour), so the rule lives here, where it is render-tested.
///
/// It never wraps. Given less than its width it shrinks rather than lose digits, down to a caller's
/// own `minimumScaleFactor` (the Safe to spend hero's, a widget's) or else
/// `AmountDisplay.lastResortScale`. Beside a name, put it in `NameAmountRow`, which gives it its
/// whole width or stacks it, so it only shrinks when a line of its own is too narrow.
public struct AmountText: View {
  @Environment(\.minimumScaleFactor) private var callerScale
  let text: String
  /// What VoiceOver reads (`AmountDisplay.spoken`): the figure `text` draws, in words.
  let spoken: String

  public init(_ money: Money, sign: MoneyFormatter.Sign = .auto, whole: Bool = false) {
    text = AmountDisplay.text(money, sign: sign, whole: whole)
    spoken = AmountDisplay.spoken(money, sign: sign, whole: whole)
  }

  public var body: some View {
    Text(text)
      .monospacedDigit()
      .lineLimit(1)
      .minimumScaleFactor(callerScale < 1 ? callerScale : AmountDisplay.lastResortScale)
      .accessibilityLabel(spoken)
  }
}

/// An amount and the words after it ("−Rs 17,287.80 since 4 Dec", "Rs 1,500.00 Monthly"): one line
/// when both fit, else the words go under the amount. The amount is never wrapped or squeezed: put
/// `AmountText` (the app's `MoneyText`) in `amount`, one view per currency.
public struct AmountPhrase<Amount: View>: View {
  private let words: String
  private let amount: Amount

  public init(_ words: String, @ViewBuilder amount: () -> Amount) {
    self.words = words
    self.amount = amount()
  }

  public var body: some View {
    ViewThatFits(in: .horizontal) {
      HStack(alignment: .firstTextBaseline, spacing: ControlSpacing.small) {
        amount
        Text(words)
      }
      VStack(alignment: .leading, spacing: NameAmountLayout.lineSpacing) {
        amount
        Text(words)
      }
    }
  }
}

/// A sentence with amounts in it ("Of a Rs 20,000.00 cap", "Over by Rs 1,200.00 today"): it wraps
/// between words, never inside an amount, with monospaced digits; VoiceOver reads the amounts in
/// words, as `MoneyText` does for a lone amount.
public struct AmountSentence: View {
  private let text: String

  public init(_ text: String) {
    self.text = text
  }

  public var body: some View {
    Text(AmountDisplay.keepingAmountsWhole(text))
      .monospacedDigit()
      .accessibilityLabel(MoneyFormatter.speakingAmounts(in: text))
  }
}
