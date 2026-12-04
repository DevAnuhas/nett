import NettKit
import SwiftUI

/// Every amount on screen goes through this view (docs/ios/BUILDER-RULES.md §3): the web's
/// formatting (`Rs 12,450.00`), monospaced digits, and VoiceOver reads it in words. In `Shared/`,
/// so the widgets use the same view (with `.privacySensitive()` on the Lock Screen).
///
/// `byDirection` applies the money-in/out colouring in ONE place. Proposed (owner question C3,
/// recommendation a): money out in the normal text colour with a minus sign, money in green with a
/// plus. Change `inColour` here if the owner picks otherwise.
struct MoneyText: View {
  let money: Money
  var sign: MoneyFormatter.Sign = .auto
  /// Whole major units (`Rs 18,400`), for hero sublines and group totals (D-039).
  var whole = false
  /// Colour money in green; otherwise the surrounding foreground style is kept (callers may grey
  /// out a void amount with `.foregroundStyle(...)`).
  var byDirection = false

  static let inColour = Color.palette.moneyIn

  var body: some View {
    Text(text)
      .monospacedDigit()
      .foregroundStyle(byDirection && money.minor > 0 ? AnyShapeStyle(Self.inColour) : AnyShapeStyle(.foreground))
      .accessibilityLabel(MoneyFormatter.spokenDescription(money, sign: sign))
  }

  private var text: String {
    guard whole else { return MoneyFormatter.format(money, sign: sign) }
    let body = MoneyFormatter.formatWhole(money)
    return sign == .always && money.minor > 0 ? "+\(body)" : body
  }
}

#Preview("Amounts") {
  List {
    MoneyText(money: Money(minor: -85_000, currency: "LKR"))
    MoneyText(money: Money(minor: 25_000_000, currency: "LKR"), sign: .always, byDirection: true)
    MoneyText(money: Money(minor: 1_840_049, currency: "LKR"), whole: true)
    MoneyText(money: Money(minor: 350, currency: "USD"))
  }
}
