/// An amount: integer minor units plus an ISO 4217 currency (`packages/core/src/types.ts` `Money`).
///
/// The API sends `{ minor, currency, formatted }`; `formatted` is ignored on decode (the app formats
/// with `MoneyFormatter`, proven equal to core's `formatMoney`) and never encoded. There is no
/// floating point anywhere near an amount.
public struct Money: Codable, Hashable, Sendable {
  /// Integer minor units (cents): `125000` LKR is Rs 1,250.00. A JavaScript safe integer.
  public var minor: Int64
  /// Upper-case ISO 4217 code, e.g. `LKR`.
  public var currency: String

  public init(minor: Int64, currency: String) {
    self.minor = minor
    self.currency = currency
  }

  /// Zero in `currency`.
  public static func zero(_ currency: String) -> Money {
    Money(minor: 0, currency: currency)
  }

  public var isZero: Bool { minor == 0 }
  public var isNegative: Bool { minor < 0 }
  public var isPositive: Bool { minor > 0 }

  /// The same amount with the sign flipped (zero stays zero).
  public var negated: Money { Money(minor: minor == 0 ? 0 : -minor, currency: currency) }

  /// The absolute amount.
  public var magnitude: Money { Money(minor: minor < 0 ? -minor : minor, currency: currency) }

  private enum CodingKeys: String, CodingKey {
    case minor, currency
  }
}
