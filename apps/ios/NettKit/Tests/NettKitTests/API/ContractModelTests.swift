import Foundation
import Testing

@testable import NettKit

/// Whether the Swift models keep everything the server sends: each 200 fixture's body, decoded by
/// the client and encoded back with `JSONEncoder.nett`, must give the same JSON. A key the model
/// drops, renames or changes shows up as a difference with its path. Display-only `formatted`
/// (Money) is never sent back, and a `null` the model leaves out is the same as `null`.
@Suite("API: models keep the server's fields")
struct ContractModelTests {
  static let decodingFixtures = ContractCases.names.filter { name in
    (try? ContractFixture.load(name).response.status) == 200
  }

  @Test("decoded and encoded back, the response is the server's JSON", arguments: decodingFixtures)
  func roundTrip(_ name: String) async throws {
    let run = try await ContractTests.run(name)
    let contract = try #require(ContractCases.all[name])
    let value = try #require(try run.outcome.get(), "\(name) decoded nothing")
    var expected = try #require(run.fixture.response.body)
    if let key = contract.wrapperKey {
      guard case .object(let wrapper) = expected, let inner = wrapper[key] else {
        Issue.record("\(name): the body has no \(key)")
        return
      }
      expected = inner
    }
    let actual = try JSONDecoder().decode(JSONValue.self, from: JSONEncoder.nett.encode(value))
    let (excused, differences) = Self.excusing(contract.unread, from: Self.differences(expected: expected, actual: actual, at: ""))
    #expect(differences.isEmpty, "\(name):\n\(differences.joined(separator: "\n"))")
    let stale = Set(contract.unread.keys).subtracting(excused)
    #expect(stale.isEmpty, "\(name): no longer in the fixture, remove from `unread`: \(stale.sorted())")
  }

  /// Splits off the differences that are a field the client does not read on purpose (`unread`):
  /// only its absence from the model, at that path with any index. Returns the paths that excused
  /// something, and what is left.
  static func excusing(_ unread: [String: String], from differences: [String]) -> (Set<String>, [String]) {
    var excused: Set<String> = []
    let left = differences.filter { difference in
      guard difference.hasSuffix(", model (missing)"), let colon = difference.firstIndex(of: ":") else { return true }
      let path = String(difference[..<colon]).replacing(/\[\d+\]/, with: "[]")
      guard unread[path] != nil else { return true }
      excused.insert(path)
      return false
    }
    return (excused, left)
  }

  @Test("a field the client does not read on purpose is excused only when the model lacks it")
  func unreadIsNarrow() {
    let unread = ["deletes[].rows": "why"]
    let (excused, left) = Self.excusing(unread, from: [
      "deletes[0].rows: server 10, model (missing)",
      "deletes[1].rows: server 2, model (missing)",
      "deletes[0].label: server \"a\", model (missing)",
      "deletes[0].rows: server 10, model 3",
    ])
    #expect(excused == ["deletes[].rows"])
    #expect(left == ["deletes[0].label: server \"a\", model (missing)", "deletes[0].rows: server 10, model 3"])
  }

  @Test("the comparison sees a dropped key, a changed value and an extra key")
  func comparisonWorks() throws {
    let expected = try APITest.json(#"{"a":1,"b":{"c":"x","formatted":"Rs 1.00"},"d":null,"e":[1,2]}"#)
    let same = try APITest.json(#"{"a":1,"b":{"c":"x"},"e":[1,2]}"#)
    #expect(Self.differences(expected: expected, actual: same, at: "").isEmpty)
    let broken = try APITest.json(#"{"a":true,"b":{},"e":[1],"f":0}"#)
    #expect(Self.differences(expected: expected, actual: broken, at: "").sorted() == [
      "a: server 1, model true", "b.c: server \"x\", model (missing)", "e: server 2 items, model 1",
      "f: server (missing), model 0",
    ])
  }

  /// Every place `actual` differs from `expected`, as `path: server …, model …`.
  static func differences(expected: JSONValue, actual: JSONValue?, at path: String) -> [String] {
    switch (expected, actual) {
    case (.object(let server), .object(let model)):
      var found: [String] = []
      for key in Set(server.keys).union(model.keys).sorted() where key != "formatted" {
        let child = path.isEmpty ? key : "\(path).\(key)"
        let serverValue = server[key]
        if serverValue == nil || serverValue == .null {
          if let modelValue = model[key], modelValue != .null {
            found.append("\(child): server \(describe(serverValue)), model \(describe(modelValue))")
          }
          continue
        }
        found += differences(expected: serverValue ?? .null, actual: model[key], at: child)
      }
      return found
    case (.array(let server), .array(let model)):
      guard server.count == model.count else {
        return ["\(path): server \(server.count) items, model \(model.count)"]
      }
      return zip(server, model).enumerated().flatMap { index, pair in
        differences(expected: pair.0, actual: pair.1, at: "\(path)[\(index)]")
      }
    default:
      return expected == actual ? [] : ["\(path): server \(describe(expected)), model \(describe(actual))"]
    }
  }

  static func describe(_ value: JSONValue?) -> String {
    switch value {
    case nil: "(missing)"
    case .null?: "null"
    case .bool(let bool)?: "\(bool)"
    case .integer(let int)?: "\(int)"
    case .number(let number)?: "\(number)"
    case .string(let string)?: "\"\(string)\""
    case .array(let array)?: "\(array.count) items"
    case .object(let object)?: "{\(object.keys.sorted().joined(separator: ","))}"
    }
  }
}

@Suite("API: fixture placeholders")
struct ContractPlaceholderTests {
  @Test("ids become UUIDs, an audit entry a number, <oversized> one character over 64 KB")
  func placeholders() {
    let (text, ids) = ContractFixture.substitutingPlaceholders(
      in: #"{"a":"<account:cash>","b":"<audit:last>","c":"<oversized>","d":"<account:cash>"}"#)
    #expect(ids["<account:cash>"] == ContractFixture.syntheticID(1))
    #expect(ids["<audit:last>"].flatMap { Int($0) } != nil)
    #expect(ids["<oversized>"]?.count == 65_537)
    #expect(text.contains(#""d":"\#(ContractFixture.syntheticID(1))""#))
  }
}
