/// A field that can be sent as an explicit `null`, for inputs where the server tells a missing key
/// ("leave as is") apart from `null` ("clear"): `projectId?: string | null` and the like.
///
/// Declare such a field as `Nullable<T>?`:
/// - `nil` omits the key (leave as is),
/// - `.null` sends `null` (clear),
/// - `.value(x)` sends `x`.
///
/// Decoding keeps the three states apart too (see the `KeyedDecodingContainer` overload below).
public enum Nullable<Value: Codable & Hashable & Sendable>: Codable, Hashable, Sendable {
  case null
  case value(Value)

  public init(from decoder: any Decoder) throws {
    let container = try decoder.singleValueContainer()
    self = container.decodeNil() ? .null : .value(try container.decode(Value.self))
  }

  public func encode(to encoder: any Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .null: try container.encodeNil()
    case .value(let value): try container.encode(value)
    }
  }

  /// The value, or nil for `.null`.
  public var value: Value? {
    if case .value(let value) = self { return value }
    return nil
  }
}

extension KeyedDecodingContainer {
  /// Synthesized `Decodable` calls this for `Nullable<T>?` properties: a missing key is `nil`, an
  /// explicit `null` is `.null` (the standard `decodeIfPresent` would turn both into `nil`).
  public func decodeIfPresent<Value>(_ type: Nullable<Value>.Type, forKey key: Key) throws -> Nullable<Value>? {
    guard contains(key) else { return nil }
    return try decode(Nullable<Value>.self, forKey: key)
  }
}
