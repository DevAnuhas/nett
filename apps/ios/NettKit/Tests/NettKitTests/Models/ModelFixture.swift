import Foundation
import Testing
@testable import NettKit

/// The hand-written JSON samples in `Fixtures/models/` (synthetic values; shapes from
/// packages/server/src/contracts.ts) and helpers to round-trip models through the app's coders.
enum ModelFixture {
  struct Missing: Error, CustomStringConvertible {
    let name: String
    var description: String { "no fixture Fixtures/models/\(name).json" }
  }

  static func data(_ name: String) throws -> Data {
    guard let url = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures/models")
    else { throw Missing(name: name) }
    return try Data(contentsOf: url)
  }

  static func decode<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
    try JSONDecoder.nett.decode(T.self, from: data(name))
  }

  /// A fixture's top-level member, re-serialised (fixtures that group several samples).
  static func member(_ key: String, of name: String) throws -> Data {
    let object = try #require(try JSONSerialization.jsonObject(with: data(name)) as? [String: Any])
    let member = try #require(object[key])
    return try JSONSerialization.data(withJSONObject: member)
  }

  /// Encodes with `JSONEncoder.nett` and decodes back with `JSONDecoder.nett`.
  static func roundTrip<T: Codable>(_ value: T) throws -> T {
    try JSONDecoder.nett.decode(T.self, from: JSONEncoder.nett.encode(value))
  }

  /// What `JSONEncoder.nett` writes, as Foundation objects to inspect keys and values.
  static func encoded<T: Encodable>(_ value: T) throws -> Any {
    try JSONSerialization.jsonObject(with: JSONEncoder.nett.encode(value), options: .fragmentsAllowed)
  }

  static func encodedObject<T: Encodable>(_ value: T) throws -> [String: Any] {
    try #require(try encoded(value) as? [String: Any])
  }

  /// JSON text as Foundation objects (for comparing JSON by value).
  static func json(_ text: String) throws -> Any {
    try JSONSerialization.jsonObject(with: Data(text.utf8), options: .fragmentsAllowed)
  }

  static func isEqualJSON(_ lhs: Any, _ rhs: Any) -> Bool {
    (lhs as AnyObject).isEqual(rhs)
  }

  /// The JSON without its `null` members: a null the model leaves out is the same as null (as the
  /// contract round trip reads it, ContractModelTests).
  static func withoutNulls(_ json: Any) -> Any {
    if let object = json as? [String: Any] {
      return object.filter { !($0.value is NSNull) }.mapValues(withoutNulls)
    }
    if let array = json as? [Any] { return array.map(withoutNulls) }
    return json
  }

  /// The JSON without Money's display-only `formatted` keys (the app never sends them back).
  static func withoutFormatted(_ json: Any) -> Any {
    if let object = json as? [String: Any] {
      return object.filter { $0.key != "formatted" }.mapValues(withoutFormatted)
    }
    if let array = json as? [Any] { return array.map(withoutFormatted) }
    return json
  }

  /// True when `value` encodes to the fixture's JSON, `formatted` aside.
  static func encodesBack<T: Encodable>(_ value: T, to fixture: Data) throws -> Bool {
    isEqualJSON(try encoded(value), withoutFormatted(try JSONSerialization.jsonObject(with: fixture)))
  }

  static func instant(_ text: String) throws -> Date {
    try #require(Instant.parse(text))
  }
}
