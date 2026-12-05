import Foundation
import Testing

@testable import NettKit

/// The one-time AI notice (docs/ai.md §8): shown once to someone whose switch is on and whose
/// consent doesn't count, only when this build has the current disclosure, never in the demo;
/// "Not now" remembered per person and per version.
@Suite("Settings: the one-time AI notice")
@MainActor
struct AINoticeTests {
  /// The sample profile: on, never agreed (the server doesn't count it while people need the notice).
  func profile(_ api: MockNettAPI) async throws -> ProfileView { try await api.me() }

  @Test(
    "due only when on, not counted, this build's text current, not the demo and not dismissed for this version",
    arguments: [
      (AIProfileFields.sample(on: true, consent: nil), false, nil, true),
      (.sample(on: false, consent: nil), false, nil, false),
      (.sample(on: true, consent: nil, consented: true), false, nil, false),
      (.sample(on: true, consent: nil, server: "2027-01-01"), false, nil, false),
      (.sample(on: true, consent: nil), true, nil, false),
      (.sample(on: true, consent: nil), false, AIDisclosure.current.version, false),
      (.sample(on: true, consent: nil), false, "2026-01-01-draft", true),
    ] as [(AIProfileFields, Bool, String?, Bool)])
  func isDue(_ fields: AIProfileFields, _ isDemo: Bool, _ dismissed: String?, _ expected: Bool) {
    #expect(AINoticeModel.isDue(fields, isDemo: isDemo, dismissedVersion: dismissed) == expected)
  }

  @Test("no fields from the server yet: never due")
  func noFields() {
    #expect(!AINoticeModel.isDue(nil, isDemo: false, dismissedVersion: nil))
  }

  @Test("Not now: closed, remembered for this version and this person, and not shown again")
  func notNow() async throws {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let notice = AINoticeModel(api: api, preferences: preferences)
    let me = try await profile(api)
    notice.check(me, blocked: false)
    let sheet = try #require(notice.sheet)
    #expect(notice.isPresented && sheet.offersAgree)
    sheet.closeDisclosure()
    notice.closed(userId: me.userId)
    #expect(notice.sheet == nil)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: me.userId)) == AIDisclosure.current.version)
    notice.check(me, blocked: false)
    #expect(notice.sheet == nil, "never twice for one version")
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: "someone-else")) == nil, "per person")
  }

  @Test("Agree: AI runs, nothing is remembered, and the notice isn't due any more")
  func agree() async throws {
    let api = MockNettAPI()
    let preferences = Preferences.inMemory()
    let notice = AINoticeModel(api: api, preferences: preferences)
    let me = try await profile(api)
    notice.check(me, blocked: false)
    let saved = try #require(await notice.sheet?.agree())
    #expect(saved.aiConsented == true)
    notice.closed(userId: me.userId)
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: me.userId)) == nil)
    notice.check(saved, blocked: false)
    #expect(notice.sheet == nil)
  }

  @Test("never while something else is up, and never twice at once")
  func blockedAndOnce() async throws {
    let api = MockNettAPI()
    let notice = AINoticeModel(api: api, preferences: .inMemory())
    let me = try await profile(api)
    notice.check(me, blocked: true)
    #expect(notice.sheet == nil)
    notice.check(me, blocked: false)
    let first = try #require(notice.sheet)
    notice.check(me, blocked: false)
    #expect(notice.sheet === first)
  }

  @Test("a closed notice with nothing up remembers nothing")
  func closedWithoutSheet() {
    let preferences = Preferences.inMemory()
    AINoticeModel(api: MockNettAPI(), preferences: preferences).closed(userId: "u")
    #expect(preferences.value(PreferenceKeys.aiNoticeDismissed(userId: "u")) == nil)
  }
}
