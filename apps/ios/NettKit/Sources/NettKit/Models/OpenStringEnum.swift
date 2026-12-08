/// A string union from the server that may grow (`'bank' | 'wallet' | ...`).
///
/// Decodes any string: known values become their case, anything else `.unknown(raw)`, which
/// encodes back to the same string. An additive server change (a new account kind, a new
/// question kind) therefore never fails a decode in an older app (docs/ios/ARCHITECTURE.md §9).
///
/// Conforming enums list their known cases in `known` and add `case unknown(String)`. Build values
/// from strings with `init(rawValue:)`, never `.unknown("bank")` for a known value: equality
/// compares cases, so `.unknown("bank") != .bank`.
public protocol OpenStringEnum: RawRepresentable, Codable, Hashable, Sendable, CustomStringConvertible
where RawValue == String {
  /// Every value this app version understands, in the server's order.
  static var known: [Self] { get }
  /// A value this app version does not know yet, kept verbatim.
  static func unknown(_ rawValue: String) -> Self
}

extension OpenStringEnum {
  /// Never fails: an unrecognised string becomes `.unknown(rawValue)`.
  public init(rawValue: String) {
    self = Self.resolve(rawValue)
  }

  public init(from decoder: any Decoder) throws {
    self = Self.resolve(try decoder.singleValueContainer().decode(String.self))
  }

  /// The known case spelled `rawValue`, else `.unknown(rawValue)`.
  public static func resolve(_ rawValue: String) -> Self {
    known.first { $0.rawValue == rawValue } ?? unknown(rawValue)
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.singleValueContainer()
    try container.encode(rawValue)
  }

  /// False for a value a newer server sent that this app version does not know.
  public var isKnown: Bool { Self.known.contains(self) }

  public var description: String { rawValue }
}
