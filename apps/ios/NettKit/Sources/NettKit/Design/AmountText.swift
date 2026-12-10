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

  /// A piece of a sentence: its words, or one of its amounts with whatever touches it up to the
  /// spaces around it ("Rs 10,000.00?", "(Rs 5.00),"): the text never breaks inside that run, so it
  /// is what has to fit a line.
  public enum SentencePiece: Equatable, Sendable {
    case words(String)
    case amount(String)

    /// The amount, when this piece is one.
    public var amount: String? {
      if case .amount(let amount) = self { amount } else { nil }
    }
  }

  /// `text` cut into its words and its amounts, in order: each amount as `MoneyFormatter` reads it
  /// back (`speakingAmounts`), widened to the spaces around it, so punctuation stuck to it stays
  /// with it (review of #117, 10 Dec 2026: "Rs 10,000.00?" fitted a line by its digits and then
  /// broke at its "?"); amounts that touch are one piece. The words between them as they are. Pure.
  public static func sentencePieces(_ text: String) -> [SentencePiece] {
    var units: [Range<String.Index>] = []
    for range in MoneyFormatter.amountRanges(in: text) {
      var lower = range.lowerBound
      var upper = range.upperBound
      while lower > text.startIndex, !text[text.index(before: lower)].isWhitespace { lower = text.index(before: lower) }
      while upper < text.endIndex, !text[upper].isWhitespace { upper = text.index(after: upper) }
      if let last = units.last, lower <= last.upperBound {
        units[units.count - 1] = last.lowerBound..<max(upper, last.upperBound)
      } else {
        units.append(lower..<upper)
      }
    }
    var pieces: [SentencePiece] = []
    var cursor = text.startIndex
    for unit in units {
      if cursor < unit.lowerBound { pieces.append(.words(String(text[cursor..<unit.lowerBound]))) }
      pieces.append(.amount(String(text[unit])))
      cursor = unit.upperBound
    }
    if cursor < text.endIndex { pieces.append(.words(String(text[cursor...]))) }
    return pieces
  }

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
      .oneLineAmount(callerScale: callerScale)
      .accessibilityLabel(spoken)
  }
}

extension View {
  /// An amount's one line: monospaced digits, never wrapped, shrinking rather than losing digits,
  /// down to the caller's `minimumScaleFactor` or else `AmountDisplay.lastResortScale`.
  fileprivate func oneLineAmount(callerScale: CGFloat) -> some View {
    monospacedDigit()
      .lineLimit(1)
      .minimumScaleFactor(callerScale < 1 ? callerScale : AmountDisplay.lastResortScale)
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

/// A sentence with amounts in it ("Of a Rs 20,000.00 cap", "Over by Rs 1,200.00 today"), with
/// monospaced digits; VoiceOver reads the amounts in words, as `MoneyText` does for a lone amount.
///
/// - **While every amount fits the line:** the sentence wraps between its words, each amount kept
///   whole by non-breaking spaces.
/// - **When an amount alone is wider than the line:** a non-breaking space no longer holds (the text
///   engine breaks at it anyway: "Payday savings: move Rs" / "50,000.00" at the largest text on a
///   390 pt phone, review of #117, 10 Dec 2026). The sentence then stacks, as rows put an amount
///   under its name: the words on their lines, each amount on a line of its own, shrunk only as
///   far as that line needs.
public struct AmountSentence: View {
  @Environment(\.minimumScaleFactor) private var callerScale
  @Environment(\.multilineTextAlignment) private var textAlignment
  private let text: String

  public init(_ text: String) {
    self.text = text
  }

  public var body: some View {
    let pieces = AmountDisplay.sentencePieces(text)
    let amounts = pieces.compactMap(\.amount)
    Group {
      if amounts.isEmpty {
        inline
      } else {
        // Asked for its natural size (a row deciding whether a name keeps 40% of the line), it is the
        // sentence on one line, as a `Text` is; given a width, it is inline or stacked as below.
        NaturalWidth {
          ViewThatFits(in: .horizontal) {
            // Its ideal width is its widest amount's (the sentence itself reports none), so this is
            // taken exactly while every amount, with the punctuation it touches, fits the line whole.
            VStack(alignment: alignment, spacing: 0) {
              inline.frame(minWidth: 0, idealWidth: 0, alignment: Alignment(horizontal: alignment, vertical: .center))
              widest(amounts)
            }
            stacked(pieces)
          }
          inline.fixedSize().hidden()
        }
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(MoneyFormatter.speakingAmounts(in: text))
  }

  /// Lines line up as the text does: leading in a row, centred in a button.
  private var alignment: HorizontalAlignment {
    switch textAlignment {
    case .leading: .leading
    case .center: .center
    case .trailing: .trailing
    }
  }

  private var inline: some View {
    Text(AmountDisplay.keepingAmountsWhole(text)).monospacedDigit()
  }

  /// The widest amount at its one-line width, drawn nowhere and taking no height.
  private func widest(_ amounts: [String]) -> some View {
    ZStack {
      ForEach(Array(amounts.enumerated()), id: \.offset) { _, amount in
        Text(AmountDisplay.keepingAmountsWhole(amount)).monospacedDigit().fixedSize()
      }
    }
    .frame(height: 0)
    .hidden()
  }

  /// The words on their lines and each amount on a line of its own.
  private func stacked(_ pieces: [AmountDisplay.SentencePiece]) -> some View {
    VStack(alignment: alignment, spacing: NameAmountLayout.lineSpacing) {
      ForEach(Array(pieces.enumerated()), id: \.offset) { _, piece in
        switch piece {
        case .words(let words):
          let trimmed = words.trimmingCharacters(in: .whitespaces)
          if !trimmed.isEmpty { Text(trimmed) }
        case .amount(let amount):
          Text(amount).oneLineAmount(callerScale: callerScale)
        }
      }
    }
  }
}

/// Its first view, sized as given, except when asked for its natural size: then the size of its
/// second view (drawn nowhere), as `AmountSentence` reports the sentence on one line.
private struct NaturalWidth: Layout {
  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard subviews.count == 2 else { return .zero }
    if proposal.width == nil { return subviews[1].sizeThatFits(.unspecified) }
    return subviews[0].sizeThatFits(proposal)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    guard subviews.count == 2 else { return }
    subviews[0].place(at: bounds.origin, proposal: ProposedViewSize(width: bounds.width, height: bounds.height))
    subviews[1].place(at: bounds.origin, proposal: .unspecified)
  }
}
