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
      (.sample(on: false, consent: nil), false, .switchedOff),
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
    #expect(ExplainAvailability.of(profile(nil, isDemo: true)) == .demo)
  }

  @Test("a changed remembered split says 'choose an answer' where there's no box to write in")
  func noticeWithoutBox() {
    #expect(ExplainAvailability.demo.shownNotice(ExplainModel.rememberedMovedOn) == ExplainAvailability.rememberedMovedOnNoWords)
    #expect(ExplainAvailability.available.shownNotice(ExplainModel.rememberedMovedOn) == ExplainModel.rememberedMovedOn)
    #expect(ExplainAvailability.switchedOff.shownNotice("Other words.") == "Other words.")
    #expect(ExplainAvailability.needsAgreement.shownNotice(nil) == nil)
  }

  @Test("an older build asks for an update, in Settings' words")
  func updateWords() {
    #expect(ExplainAvailability.needsUpdate.message == AISettingsModel.updateNeeded)
  }
}
