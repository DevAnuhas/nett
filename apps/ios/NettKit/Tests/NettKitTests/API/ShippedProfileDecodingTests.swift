import Foundation
import Testing

@testable import NettKit

/// Builds already on phones read `/v1/me` with `ProfileView` as it was before the AI fields:
/// `aiEnabled`, `aiConsent`, `aiConsented` and `aiDisclosureVersion` are keys they don't know. Synthesized `Decodable` with
/// `JSONDecoder.nett` ignores unknown keys, so the server can add fields without breaking them.
///
/// This pins that against the server's real answers. Every recorded `/v1/me` answer, AI fields
/// included, must decode with the older shape through the client's own decoding
/// (`LiveNettAPI.decode`). A stricter decoder can then never slip in and break the builds already
/// installed when the server grows.
@Suite("Contract: builds from before the AI fields still read /v1/me")
struct ShippedProfileDecodingTests {
  // MARK: The shape shipped (frozen)

  // `ProfileView` and its nested types as every build up to cefcbb11 has them (Models/Access.swift
  // there, unchanged since the first app commit but for `trackFrom`). Never update these: they
  // stand for the apps already installed.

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

    /// The same profile as this build reads it, in the shipped shape.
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

  @Test("the server's /v1/me answers carry the AI fields, and the shape shipped before them reads every one")
  func shippedShapeReadsTodaysAnswers() throws {
    let answers = try Self.meAnswers()
    let names = answers.map(\.name)
    #expect(names.contains("get-me") && names.contains("patch-me-ai"), "the reads and the agreement are recorded")
    for answer in answers {
      let body = try #require(answer.response.body, "\(answer.name): no body")
      let data = try JSONEncoder().encode(body)
      let object = try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
      for key in ["aiEnabled", "aiConsent", "aiConsented", "aiDisclosureVersion"] {
        #expect(object[key] != nil, "\(answer.name): \(key), a key a shipped build doesn't know, which this test exists for")
      }
      let shipped = try LiveNettAPI.decode(ShippedProfileView.self, from: data)
      let current = try LiveNettAPI.decode(ProfileView.self, from: data)
      #expect(shipped == ShippedProfileView(current), "\(answer.name): a shipped build reads what this one does")
    }
  }

  @Test("an answer with keys no build knows yet still decodes, in the shipped shape and in this one")
  func unknownKeysIgnored() throws {
    let answer = try #require(try Self.meAnswers().first { $0.name == "get-me" })
    guard case .object(var fields) = try #require(answer.response.body) else {
      Issue.record("get-me's body is an object")
      return
    }
    fields["someFieldFromANewerServer"] = .object(["nested": .array([.integer(1), .null])])
    let data = try JSONEncoder().encode(JSONValue.object(fields))
    let shipped = try LiveNettAPI.decode(ShippedProfileView.self, from: data)
    #expect(shipped == ShippedProfileView(try LiveNettAPI.decode(ProfileView.self, from: data)))
  }
}
