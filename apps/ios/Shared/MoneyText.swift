import NettKit
import SwiftUI

/// Every amount on screen goes through this view (docs/ios/BUILDER-RULES.md §3): NettKit's
/// `AmountText` (the web's formatting, `Rs 12,450.00`, monospaced digits, ONE line that never wraps
/// or loses digits; VoiceOver reads it in words) in the app's colours. In `Shared/`, so the widgets
/// use the same view (with `.privacySensitive()` on the Lock Screen).
///
/// Beside a name, put it in `NameAmountRow`: the amount keeps its whole width and moves under the
/// name rather than squeeze it (owner, 9 Dec 2026). An amount inside a sentence is `AmountSentence`.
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
    AmountText(money, sign: sign, whole: whole)
      .foregroundStyle(byDirection && money.minor > 0 ? AnyShapeStyle(Self.inColour) : AnyShapeStyle(.foreground))
  }
}

#Preview("Amounts") {
  List {
    MoneyText(money: Money(minor: -85_000, currency: "LKR"))
    MoneyText(money: Money(minor: 25_000_000, currency: "LKR"), sign: .always, byDirection: true)
    MoneyText(money: Money(minor: 1_840_049, currency: "LKR"), whole: true)
    MoneyText(money: Money(minor: 350, currency: "USD"))
    NameAmountRow {
      Text("Combank Savings Account With A Long Name")
    } amount: {
      MoneyText(money: Money(minor: -1_234_567_890, currency: "LKR")).fontWeight(.semibold)
    }
  }
}

#Preview("Amounts, largest text") {
  List {
    NameAmountRow {
      Text("Combank Savings Account With A Long Name")
    } amount: {
      MoneyText(money: Money(minor: -1_234_567_890, currency: "LKR")).fontWeight(.semibold)
    }
    MoneyText(money: Money(minor: -1_234_567_890, currency: "LKR")).font(.largeTitle)
  }
  .dynamicTypeSize(.accessibility5)
}
