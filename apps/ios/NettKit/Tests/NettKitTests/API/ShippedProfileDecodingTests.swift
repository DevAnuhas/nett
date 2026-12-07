import Foundation
import Testing

@testable import NettKit

/// The legacy `/v1/me` wire and the pre-AI decoder shape from source `cefcbb11`.
@Suite("Contract: legacy /v1/me and the pre-AI source decoder")
struct LegacyProfileDecodingTests {
  // Keep the frozen shape from Models/Access.swift at cefcbb11.

  struct ShippedSetupSteps: Decodable, Equatable {
    let accountsDone: Bool
    let shortcutDone: Bool
    let firstImportDone: Bool
    let agentDone: Bool
  }

  struct ShippedOnboarding: Decodable, Equatable {
    let accountsDone: Bool
    let shortcutDone: Bool
    let firstImportDone: Bool
    let agentDone: Bool
    let dismissed: Bool
    let continued: ShippedSetupSteps
  }

  struct ShippedProfileView: Decodable, Equatable {
    let userId: String
    let email: String?
    let displayName: String?
    let baseCurrency: String
    let timeZone: String
    let pushThresholdMajor: Int
    let digestHour: Int
    let cashCheckWeekday: Int
    let onboarding: ShippedOnboarding
    let isDemo: Bool
    let trackFrom: String?

    /// The legacy fields from the current decoder, expressed in the frozen shape.
    init(_ profile: ProfileView) {
      userId = profile.userId
      email = profile.email
      displayName = profile.displayName
      baseCurrency = profile.baseCurrency
      timeZone = profile.timeZone
      pushThresholdMajor = profile.pushThresholdMajor
      digestHour = profile.digestHour
      cashCheckWeekday = profile.cashCheckWeekday
      let steps = profile.onboarding.continued
      onboarding = ShippedOnboarding(
        accountsDone: profile.onboarding.accountsDone, shortcutDone: profile.onboarding.shortcutDone,
        firstImportDone: profile.onboarding.firstImportDone, agentDone: profile.onboarding.agentDone,
        dismissed: profile.onboarding.dismissed,
        continued: ShippedSetupSteps(
          accountsDone: steps.accountsDone, shortcutDone: steps.shortcutDone, firstImportDone: steps.firstImportDone,
          agentDone: steps.agentDone))
      isDemo = profile.isDemo
      trackFrom = profile.trackFrom
    }
  }

  // MARK: The server's answers

  /// Every recorded 200 answer to `GET` or `PATCH /v1/me`, in recording order.
  static func meAnswers() throws -> [ContractFixture] {
    try ContractFixture.indexedNames().map { try ContractFixture.load($0) }
      .filter { $0.request.path == "/v1/me" && $0.response.status == 200 }
  }

  @Test("recorded GET and PATCH /v1/me responses keep the legacy wire")
  func readsLegacyAnswers() throws {
    let answers = try Self.meAnswers()
    let names = answers.map(\.name)
    #expect(names.contains("get-me") && names.contains("patch-me"))
    for answer in answers {
      let body = try #require(answer.response.body, "\(answer.name): no body")
      let data = try JSONEncoder().encode(body)
      let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
      for key in ["aiEnabled", "aiConsent", "aiConsented", "aiDisclosureVersion"] {
        #expect(object[key] == nil, "\(answer.name) keeps \(key) off the legacy wire")
      }
      let shipped = try LiveNettAPI.decode(ShippedProfileView.self, from: data)
      let current = try LiveNettAPI.decode(ProfileView.self, from: data)
      #expect(shipped == ShippedProfileView(current), "\(answer.name) decodes with the frozen source shape")
    }
  }

  @Test("the pre-AI source decoder ignores additive AI fields and nested unknown keys")
  func additiveFields() throws {
    let answers = try Self.meAnswers().filter { $0.name == "get-me" || $0.name == "patch-me" }
    #expect(answers.count == 2)
    for answer in answers {
      guard case .object(var fields) = try #require(answer.response.body) else {
        Issue.record("\(answer.name)'s body is an object")
        continue
      }
      let version = AIDisclosure.current.version
      fields["aiEnabled"] = .bool(true)
      fields["aiConsent"] = .object(["version": .string(version), "at": .string("2026-12-01T04:30:00.000Z")])
      fields["aiConsented"] = .bool(true)
      fields["aiDisclosureVersion"] = .string(version)
      fields["someFieldFromANewerServer"] = .object(["nested": .array([.integer(1), .null])])
      let data = try JSONEncoder().encode(JSONValue.object(fields))
      let shipped = try LiveNettAPI.decode(ShippedProfileView.self, from: data)
      let current = try LiveNettAPI.decode(ProfileView.self, from: data)
      #expect(shipped == ShippedProfileView(current))
      #expect(current.aiEnabled == true && current.aiConsent?.version == version)
    }
  }
}
