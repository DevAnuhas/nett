import Foundation
import Testing

@testable import NettKit

/// Every per-user preference goes with the account (`PreferenceKeys.removeAll(of:from:)`): read
/// from the source, so a new per-user key can't be left out the way a comment alone allowed.
@Suite("Settings: every per-user preference goes with its account")
struct PreferenceKeysScanTests {
  @Test("every PreferenceKeys function taking userId: is removed by removeAll")
  func everyPerUserKeyRemoved() throws {
    let text = String(
      decoding: try KitRepo.data("apps/ios/NettKit/Sources/NettKit/Features/Settings/Preferences.swift"), as: UTF8.self)
    let keys = text.matches(of: #/public static func (\w+)\(userId: String\)/#).map { String($0.output.1) }
    #expect(keys.count >= 5, "the per-user keys are found (\(keys))")
    let start = try #require(text.range(of: "public static func removeAll(of userId: String"))
    let body = String(text[start.upperBound...].prefix(while: { $0 != "}" }))
    for key in keys {
      #expect(body.contains("remove(\(key)(userId: userId))"), "\(key) is a per-user key removeAll misses")
    }
  }
}
