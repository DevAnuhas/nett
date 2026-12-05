import Foundation
import Testing

@testable import NettKit

/// Something else's words box, by the person's AI state (docs/ai.md §8, §9): offered when AI can
/// run for them; otherwise why, in words, with "Read and agree" only when the reason is consent.
@Suite("Questions: when Something else can work it out from words")
@MainActor
struct ExplainAvailabilityTests {
  func profile(_ fields: AIProfileFields?, isDemo: Bool = false) -> ProfileView {
    var profile = SampleData.startingProfile
    profile.isDemo = isDemo
    profile.aiEnabled = fields?.aiEnabled
    profile.aiConsent = fields?.aiConsent
    profile.aiConsented = fields?.aiConsented
    profile.aiDisclosureVersion = fields?.aiDisclosureVersion
    return profile
  }

  @Test(
    "each state, its words, and Read and agree only for consent",
    arguments: [
      (AIProfileFields.sample(on: true, consent: nil, consented: true), false, ExplainAvailability.available),
      (.sample(on: true, consent: nil), false, .needsAgreement),
      (.sample(on: true, consent: nil, server: "2027-01-01"), false, .needsUpdate),
      (.sample(on: false, consent: nil, consented: true), false, .switchedOff),
      (.sample(on: true, consent: nil, consented: true), true, .demo),
    ] as [(AIProfileFields, Bool, ExplainAvailability)])
  func states(_ fields: AIProfileFields, _ isDemo: Bool, _ expected: ExplainAvailability) {
    let availability = ExplainAvailability.of(profile(fields, isDemo: isDemo))
    #expect(availability == expected)
    #expect((availability.message == nil) == (expected == .available))
    #expect(availability.offersAgreement == (expected == .needsAgreement))
  }

  @Test("no AI fields from the server yet, or no profile: the server decides, so the words box is offered")
  func serverDecides() {
    #expect(ExplainAvailability.of(profile(nil)) == .available)
    #expect(ExplainAvailability.of(nil) == .available)
  }

  @Test("an older build asks for an update, in Settings' words")
  func updateWords() {
    #expect(ExplainAvailability.needsUpdate.message == AISettingsModel.updateNeeded)
  }
}
